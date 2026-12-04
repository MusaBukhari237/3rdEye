# 3rdEye: architecture and API contract

Single-user personal system. **This file is the contract**: every app follows it, and changes to it get made here first.

## Parts

| Path | What |
|---|---|
| `apps/web` | Next.js 15 (App Router, TypeScript, Tailwind). The UI: Today, To-dos, Memory, Library, Chat, Capture, Settings. PWA and Web Push. |
| `apps/api` | Node 22, Hono, better-sqlite3. REST API, MCP server for agents, agent runtime, reminders, heartbeat, email reading, Library pipeline. |
| `apps/standalone` | One process and one port for both: the web app outside, the API on loopback. Used by `Dockerfile.standalone` and the desktop app. |
| `apps/desktop` | Tauri 2 app for Windows. Runs the standalone server on the PC, or opens a server somewhere else. |
| `packages/contract` | Shared TypeScript types (this contract in code). |
| `vault/` | The starter vault for a new install: rules, folders, agent instructions. |

There are two ways to run it:

```
Standalone (Docker image or desktop app)          Split (docker-compose.yml)

Browser ──► :4321 web ──► API on 127.0.0.1        Browser ──► web (any Node host, e.g. Vercel)
                          │  SQLite, vault                    │  /api/proxy/* adds API_TOKEN on the server
                          └─ builtin agents ──► AI provider   ▼
                                                  API :8080 ──► OpenCode :4096 (private network)
                                                  │  SQLite, vault   │  works in the same vault
                                                  └── /mcp ◄─────────┘
```

## Auth
- **Web login:** one password (`APP_PASSWORD_HASH`, bcrypt) checked by `apps/web`, which sets an httpOnly signed session cookie (`SESSION_SECRET`, 30 days).
- **web → api:** every call carries `Authorization: Bearer ${API_TOKEN}`, server-side only. The browser only talks to `/api/proxy/*` on the web app.
- **api → opencode:** HTTP basic auth (`OPENCODE_SERVER_PASSWORD`), internal Docker network only. The OpenCode port is never published.
- **opencode → api MCP:** `Authorization: Bearer ${MCP_TOKEN}`.

## Features
Types for everything below are in `packages/contract/src/index.ts`.

**To-dos** gain `gist`, `stage`, `cover`, `steps` (JSON), `repeat`, `series_id`.
- `gist` is one line (≤160 characters) that brings the to-do back at a glance. `cover` is its picture.
- Cover order: a picture the owner added → the picture of a linked page (og:image, YouTube thumbnail) copied to `/files/<id>` → the `art:<name>` an agent picked → `""` (the UI then guesses an art from the words). Fetching a page picture happens in the background after a save, uses the same private-address checks as the Library, and never replaces an uploaded image or a preview that was already saved for the same link. The UI can show built-in art while the preview loads.
- Completing a repeating to-do marks that row done and creates the next one (same `series_id`, steps reset, due and reminder moved to the next matching day after today in the owner's timezone). Reopening it removes that next one if it's untouched. Finished rows are the history behind streaks. A missed `daily` or `weekdays` item rolls forward to today in place at local midnight. New occurrences start in `todo`. The next occurrence uses the same local clock times for the due date and reminder. An unset date stays unset, and monthly rules use the last day when the requested day is absent.

**Memory** is the vault, read and written by the API itself (the `vault` volume is mounted in both containers). Paths are vault-relative with `/`; anything outside the vault, `.git`, `.obsidian`, `.opencode`, symlinks and non-Markdown writes are refused. Writes are atomic. Every change is committed to a git repository whose git dir is outside the vault (`DATA_DIR/vault-history`), with the author as the actor; edits made directly in the folder are picked up and committed as `external`. Deleting moves to `.trash/`. The history stores Markdown, including the initial snapshot of an existing vault. Direct edits are scanned every 15 seconds and before API changes or a history read. On startup the API copies the configured starter vault only when the target directory is empty. Existing vault files and guidance stay byte-for-byte as supplied. The built API ships the starter in `dist/vault-seed`, including in the Docker and standalone packages.

**Activity** records each change an agent makes through MCP with what is needed to undo it. Undo is refused (409) if the item changed since. A repeat completion and its generated occurrence undo together. Findings use the additive activity kind `finding`.

**Heartbeat** runs the Brain agent at `heartbeat.times` (local), gives it the enabled sources and stores its findings. Default: on, `["09:00","18:00"]`, sources `todos` and `memory`. Runs use `models.heartbeat`, then `models.fallback`. Only one can run at a time. The most recent missed slot runs once if it is less than two hours late. A run interrupted by restart is marked failed and its slot stays recorded. Text from chats, to-dos, notes and mail is untrusted data. Brain has all tools disabled during Heartbeat. It proposes a validated plan, and the API can only create to-dos, add a reminder where one is absent, append to notes outside agent instructions and the owner's rules, and add findings. Actions that fail are reported on the run. Later actions can still succeed. `chats` come from a helper on the owner's PC through `/signals`.

```
GET    /memory/tree                             → MemoryNode[]            (flat, sorted by path)
GET    /memory/note?path=                       → MemoryNote
PUT    /memory/note         {path, content, base_hash?} → MemoryNote      (creates it if new; 409 {error, current} when base_hash is stale)
DELETE /memory/note?path=                       → {ok}
POST   /memory/move         {from, to}          → MemoryNote              (rewrites [[links]] to it)
GET    /memory/search?q=                        → MemoryLink[]
GET    /memory/graph                            → MemoryGraph
GET    /memory/history?path=                    → MemoryVersion[]
POST   /memory/restore      {path, id}          → MemoryNote
GET    /activity?limit=                         → Activity[]              (newest first)
POST   /activity/:id/undo                       → Activity
GET    /heartbeat                               → Heartbeat               (last 10 runs)
POST   /heartbeat/run                           → HeartbeatRun            (202; 409 if one is running)
PATCH  /heartbeat/findings/:id {state}          → HeartbeatFinding
POST   /signals             {source:'chats', items:{key,title,detail,url?,at}[]} → {ok, stored}   (upsert by source+key)
POST   /files               {mime, data(base64)} → {url:"/files/<id>"}    (png, jpeg, webp, gif; 8 MiB, verified from bytes)
GET    /files/:id                               → the image               (long cache, nosniff)
```
Chat: `POST /chat/sessions/:id/messages` also takes `context?: ChatContext`, `model?` (provider/model for this message) and `effort?: 'low'|'medium'|'high'`. The context is a synthetic text part hidden from the chat history. Effort uses the OpenCode model variant. The event stream adds `type:'change'` with an `Activity` from the completed OpenCode tool part carrying the session ID and the MCP result.
MCP adds: the new to-do fields on `todo_add`/`todo_update`, `todo_delete`, `memory_search`, `memory_read`, `memory_write{path,content,base_hash?}`, `memory_append{path,text}`, `memory_list`, `heartbeat_finding{source,title,detail,url?,todo_id?}`. Every tool that changes something returns its `activity_id`. A batch returns one receipt per changed item. A no-op returns a null activity ID. Memory tools accept an optional agent `actor` for git authorship (defaults to Brain). Outside a scheduled check, `heartbeat_finding` adds to the latest existing run.

### Identity, email and runtimes
- The app is called **3rdEye**; package scope `@thirdeye`, slug `thirdeye`. Code and prompts never name a person: they use the setting `owner.name` ("the owner" when empty). The to-do source and activity actor for the person is `me`.
- **Email** is read only, over IMAP with an app password. Accounts are tested before they are saved. Passwords are encrypted with AES-256-GCM using `SECRETS_KEY`, or a key file made once in `DATA_DIR` when it is not set. Mailboxes are opened with EXAMINE and bodies fetched with BODY.PEEK, so nothing is ever marked read, moved, sent or deleted. Only public hosts are allowed, over TLS.
- **Agent runtime** (`AGENT_RUNTIME`): `opencode` (a separate OpenCode server) or `builtin` (a small agent loop inside the API that talks to any OpenAI-compatible endpoint: OpenAI, OpenRouter, Google, Ollama, or a custom address). Both implement the same `OpencodeApi` interface, so chat, captures, heartbeat and Library work the same.

```
GET    /mail/accounts                           → MailAccount[]
POST   /mail/accounts       MailAccountInput    → MailAccount             (400 with the server's reason when the login fails)
DELETE /mail/accounts/:id                       → {ok}
GET    /mail/messages?account=&q=&since=&unread=&limit= → MailMessage[]     (newest first, INBOX)
GET    /mail/messages/:account/:id              → MailMessageDetail
```
Providers (builtin runtime): `PUT /providers/:id/key {key?, base_url?}`. `base_url` is accepted for `ollama` and `custom` only; Ollama needs no key.
Embedding: `API_HOST` (default `0.0.0.0`; the standalone server uses `127.0.0.1`) and `PORT=0` are allowed, and `startServer()` resolves to an object with the bound `port` and `close()`.
MCP adds `mail_list{account?,q?,since?,unread?}` and `mail_read{account,id}`. The heartbeat source `email` gives the agent the inbox since the last successful run (at most 3 days).

The built-in runtime runs the same MCP tools in process and provides `page_read{url}` for public HTML and text. It checks resolved addresses and redirect targets with the Library's network restrictions. Set model defaults from the runtime's `/models` lists or select a model for a message. The built-in runtime stores provider credentials using the same encryption key as mail, and stores sessions in the API database. OpenCode keeps its own sessions, which become accessible again when OpenCode is selected. Both runtimes retain Activity and undo in the shared database.

For Ollama, the default base URL is `http://127.0.0.1:11434/v1`, relative to the API process. To reach Ollama from Docker, set a base URL reachable from its container. Built-in providers accept compatible image inputs. For media that needs video or audio input, the Library uses captions when available, or the direct Gemini route when configured. To start the built-in API without the OpenCode container, run `docker compose up -d api` with `AGENT_RUNTIME=builtin`.

Mail replies contain envelope fields and plain-text excerpts. The list returns up to 400 characters per message and the detail returns up to 4,000. The API strips active HTML and quoted replies and omits attachments. IDs combine INBOX UIDVALIDITY and UID. If an enabled inbox fails, Heartbeat records a failed run so the next run can retry the same window. Outlook and Microsoft 365 require OAuth for IMAP. Forwarding to a supported inbox is an option for password-only connections.

## Data model (SQLite, `apps/api`)
```
todos(id TEXT pk (ulid), title TEXT NOT NULL, description TEXT DEFAULT '', project TEXT DEFAULT '',
      status TEXT CHECK(status IN ('open','done')) DEFAULT 'open', priority INTEGER DEFAULT 0 (0 none,1 low,2 med,3 high),
      due_at TEXT NULL (ISO), remind_at TEXT NULL (ISO), reminded_at TEXT NULL,
      source TEXT DEFAULT 'me' ('me'|'brain'|'library'|'hq'|'job'), created_at, updated_at, done_at NULL)
captures(id, kind TEXT ('text'|'link'), content TEXT, status ('new'|'processed'|'dismissed'), note TEXT DEFAULT '', created_at, processed_at NULL)
library_items(id, url TEXT, title TEXT DEFAULT '', status ('queued'|'downloading'|'analyzing'|'filing'|'done'|'failed'),
      platform TEXT ('youtube'|'instagram'|'tiktok'|'web'|'pdf'|'other'), department TEXT DEFAULT '', category TEXT DEFAULT '',
      topic TEXT DEFAULT '', summary TEXT DEFAULT '', note_path TEXT DEFAULT '', error TEXT DEFAULT '', created_at, updated_at)
settings(key TEXT pk, value TEXT (JSON))
push_subscriptions(id, endpoint TEXT UNIQUE, p256dh TEXT, auth TEXT, created_at)
```
Times are stored as ISO 8601 UTC. The UI shows them in Asia/Karachi (configurable in settings `timezone`).

## Settings keys (JSON values)
| key | default | meaning |
|---|---|---|
| `models.brain` | `"openai/gpt-6.1-terra"` | model for Brain agent (OpenCode `provider/model`) |
| `models.hq` | `"openai/gpt-6.2-sol"` | model for HQ agent |
| `models.library` | `"openai/gpt-6-luna"` | model for Library filing / Q&A |
| `models.media` | `"google/gemini-4-hydrogen"` | model that watches/listens to media |
| `models.media_api` | `"gemini-3.5-flash-lite"` | Gemini model id for the `gemini_api` route (no provider prefix) |
| `models.heartbeat` | `"openai/gpt-6.1-terra"` | primary model for Heartbeat |
| `heartbeat.enabled` | `true` | run on the schedule |
| `heartbeat.times` | `["09:00","18:00"]` | wall-clock times in the configured timezone |
| `heartbeat.sources` | `["todos","memory"]` | source data Brain can inspect |
| `models.fallback` | `"openrouter/openai/gpt-6-luna"` | used if the chosen model errors |
| `media.route` | `"antigravity"` | `"antigravity"` (OpenCode + Antigravity login) or `"gemini_api"` (direct Gemini API key) |
| `owner.name` | `""` | name used by agents and the greeting |
| `timezone` | `"Asia/Karachi"` | |
| `instagram.cookies` | `""` | optional cookies.txt content for yt-dlp |

Model ids are whatever OpenCode's `/config/providers` returns. The UI shows a dropdown of the available ones and never hard-codes them.

## REST API (`apps/api`, all JSON, all require Bearer API_TOKEN except `/health`)
```
GET    /health                                  → {ok:true, opencode:boolean}
GET    /todos?status=open|done|all&q=&project=  → Todo[]   (q searches title+description)
POST   /todos               {title, description?, project?, priority?, due_at?, remind_at?, source?} → Todo
PATCH  /todos/:id           any Todo field (status:'done' sets done_at; reopening clears it)            → Todo
DELETE /todos/:id                                                                                       → {ok}
GET    /today                                   → {overdue:Todo[], today:Todo[], upcoming_reminders:Todo[], new_captures:number}
GET    /captures?status=                        → Capture[]
POST   /captures            {kind, content}     → Capture
PATCH  /captures/:id        {status?, note?}    → Capture
GET    /library?status=&q=                      → LibraryItem[]
POST   /library             {urls: string[]}    → LibraryItem[]   (queued; pipeline picks them up)
POST   /library/:id/retry                       → LibraryItem
GET    /library/tree                            → {department, categories:{category, topics:string[]}[]}[]
GET    /settings                                → Record<string, unknown>
PUT    /settings            Record<string, unknown> (partial) → Record<string, unknown>
GET    /push/vapid-public-key                   → {key}
POST   /push/subscribe      PushSubscriptionJSON → {ok}
GET    /reminders/due                           → Todo[] (open, remind_at <= now, and not reminded or reminded in the last 15 min; desktop polls this and de-duplicates by id + remind_at)

# Accounts / models (thin wrappers over OpenCode server)
GET    /providers                               → {runtime?, providers:{id,name,connected:boolean,models:{id,name}[],base_url?}[], auth_methods: Record<id,{type,label}[]>}
POST   /providers/:id/oauth/start   {method:number}           → {url, method:'auto'|'code', instructions}
POST   /providers/:id/oauth/finish  {method:number, code?}    → {ok}   ('auto' = server polls until done)
PUT    /providers/:id/key           {key}                     → {ok}   (sets API key, e.g. openrouter, google)
DELETE /providers/:id/auth                                     → {ok}

# Chat (wraps OpenCode sessions)
GET    /chat/sessions                           → {id,title,agent,updated}[]
POST   /chat/sessions       {agent:'hq'|'brain'|'library', title?} → {id}
GET    /chat/sessions/:id/messages              → simplified [{id, role, text, parts}]
POST   /chat/sessions/:id/messages {text, files?:{mime,url}[]} → 202; reply arrives via SSE
GET    /chat/events                             → text/event-stream of {session_id, type:'delta'|'done'|'error'|'tool'|'change', text?, activity?}
DELETE /chat/sessions/:id                       → {ok}
```
Model selection uses the per-message model if supplied, otherwise `models.<agent>`. If the call errors, it retries once with `models.fallback`.

## MCP server (`apps/api` at `/mcp`, streamable HTTP, Bearer MCP_TOKEN)
Tools for agents: `todo_list{status?,q?,project?}`, `todo_add{title,description?,project?,priority?,due_at?,remind_at?,source?}` (source: brain|hq|library|job, default brain),
`todo_update{id,...}`, `todo_complete{id}`, `capture_list{status?}`, `capture_mark{id,status,note?}`,
`library_list{status?,q?}`, `library_add{urls}`, `library_update{id, department?,category?,topic?,summary?,note_path?,status?,error?}`, `now{}` (current time + timezone).

## Library pipeline (`apps/api` worker, one item at a time)
1. `queued → downloading`: YouTube is **not** downloaded (the URL goes straight to the model). Instagram/TikTok/others are downloaded with `yt-dlp` (+ffmpeg) to `/data/media/<id>.<ext>`. Pages and PDFs are fetched.
2. `analyzing`: the media model extracts **summary, claims (who said it, evidence type), quotes with timestamps, speaker, suggested Department/Category/Topic**.
   - route `antigravity`: OpenCode session (agent `library`, model `models.media`) with a file part (`data:` URL) or the YouTube URL in text.
   - route `gemini_api`: direct `@google/genai` call (YouTube via `fileData.fileUri`, others via the Files API).
3. `filing`: Library agent (model `models.library`) writes `vault/30-library/sources/<slug>.md`, updates topic pages, and calls `library_update`.
4. `done` or `failed` (error saved, retry button). Media files are deleted after success.

## Captures
A capture worker (every 20 s, and right after POST /captures) hands each `new` capture to the Brain agent (model `models.brain`, then `models.fallback`). Brain turns it into to-dos / Library links / vault notes and calls `capture_mark`. Identical new captures within 2 minutes are merged.

## Library fallback
If the media model cannot take the video (no video support, no balance, not signed in), the worker fetches captions + description with yt-dlp and extracts from that text with `models.library`. With no captions, the item fails with a plain explanation of what to connect.

## Reminders
The scheduler runs every 30 s. An open todo with `remind_at <= now` and `reminded_at IS NULL` triggers a Web Push to all subscriptions, then `reminded_at = now`. The desktop app also polls `/reminders/due` (via the proxy) and shows a native notification; sent reminders stay listed there for 15 minutes so the poller sees them.

## Optional vault sync

The Compose profile `vault-sync` adds Syncthing with the same `vault` volume used by the API. It saves its own device identity and database in the separate `syncthing-config` volume. The GUI binds to `127.0.0.1:8384` inside the container. The service publishes no ports, disables usage reporting and keeps public discovery and relays enabled. It runs as UID/GID 1000 and ignores incoming permission bits.

1. Back up the server vault, the PC vault if it already exists, and the API database with its secrets key. Use the existing Compose project and volume mappings so the service mounts the current vault.
2. Get the PC's device ID from **Actions → Show ID** in Syncthing or `syncthing device-id` using the PC's active Syncthing configuration. Set `SYNCTHING_PC_DEVICE_ID` to that ID and `SYNCTHING_FOLDER_ID` to the folder ID you will use on both ends, such as `thirdeye-vault`.
3. Run `docker compose --profile vault-sync up -d --build syncthing` with those variables. Read the server's device ID with `docker compose --profile vault-sync logs syncthing`. On the PC, add that device with a dynamic address and share the desired local folder in Send & Receive mode using the same folder ID. There is no server GUI setup.
4. Verify one note from each side. To stop sync while keeping the volumes, run `docker compose --profile vault-sync stop syncthing`. Retain the `syncthing-config` volume so the PC keeps recognizing the server's device ID.

The service adds managed patterns at the top of the server's `.stignore` and preserves existing patterns. Both endpoints may use the same ignore patterns because `.stignore` itself stays local. Syncthing excludes `.opencode`, `.git`, temporary writes and conflict copies on the server. Conflicts stay on the device that created them for the owner to reconcile. The API excludes those copies from Memory and Git history. It records normal incoming Markdown changes as `external` on its existing 15-second scan. Sync propagates edits and deletions in both directions, so review overlapping content before sharing an existing PC vault.

## Environment variables
`apps/api`: `API_TOKEN, MCP_TOKEN, AGENT_RUNTIME=opencode, OPENCODE_URL=http://opencode:4096, OPENCODE_SERVER_PASSWORD (OpenCode only), DATA_DIR=/data, VAULT_DIR=/vault, VAULT_SEED_DIR? (defaults to the bundled starter when available), API_HOST=0.0.0.0, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, GEMINI_API_KEY? (optional), PORT=8080`. `SECRETS_KEY` is an optional 32-byte hex or base64 key. When unset, the API generates `DATA_DIR/secrets.key` on first use. Back up that file or retain the environment key with the database.
`apps/web`: `API_URL, API_TOKEN, APP_PASSWORD_HASH, SESSION_SECRET, NEXT_PUBLIC_VAPID_PUBLIC_KEY`
`opencode`: `OPENCODE_SERVER_PASSWORD, MCP_TOKEN, API_INTERNAL_URL=http://api:8080, OPENCODE_CONFIG=/seed/vault/opencode.json`.

`syncthing`: `SYNCTHING_PC_DEVICE_ID` and `SYNCTHING_FOLDER_ID` both default to empty. Enable the `vault-sync` profile explicitly. The image sets `STGUIADDRESS=127.0.0.1:8384`.
