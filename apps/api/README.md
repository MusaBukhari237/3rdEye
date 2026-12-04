# @thirdeye/api

The 3rdEye backend: REST API, MCP server for the agents, reminder scheduler, Library pipeline and OpenCode bridge. The contract is [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md); shared types are in `packages/contract`.

## Run locally

Needs Node 22.12 or newer and pnpm. The Library pipeline also needs `ffmpeg`, `ffprobe` and `yt-dlp` on the PATH.

```sh
pnpm install
cp apps/api/.env.example apps/api/.env   # then fill it in
pnpm --filter @thirdeye/api dev              # reloads on change, reads apps/api/.env
```

For local use set `DATA_DIR=./data` and point `OPENCODE_URL` at a running `opencode serve` (started in the `vault/` folder with `OPENCODE_SERVER_PASSWORD`, `MCP_TOKEN` and `API_INTERNAL_URL=http://127.0.0.1:8080`). The API starts without OpenCode: to-dos, captures, settings and MCP work; chat and accounts answer 502 and queued Library items wait.

On Windows the Antigravity plugin **opens your default browser** as soon as a Google sign-in is started. Set `OPENCODE_HEADLESS=1` for a local OpenCode to get a link and code box instead.

| Command | What |
|---|---|
| `pnpm --filter @thirdeye/api dev` | run with reload |
| `pnpm --filter @thirdeye/api build` | bundle to `dist/` |
| `pnpm --filter @thirdeye/api start` | run the build (set the environment yourself) |
| `pnpm --filter @thirdeye/api test` | vitest (the ffmpeg tests are skipped if ffmpeg is missing) |
| `pnpm --filter @thirdeye/api typecheck` | `tsc --noEmit` |

## Environment variables

| Name | Required | Default | Notes |
|---|---|---|---|
| `API_TOKEN` | yes | | at least 16 characters; the web app sends it |
| `MCP_TOKEN` | yes | | at least 16 characters, different from `API_TOKEN`; the agents send it to `/mcp` |
| `OPENCODE_SERVER_PASSWORD` | yes | | same value in the `opencode` service |
| `OPENCODE_URL` | | `http://opencode:4096` | |
| `DATA_DIR` | | `/data` | `home.db` and temporary `media/` |
| `VAULT_DIR` | | `/vault` | accepted for the contract; the API does not read the vault itself |
| `PORT` | | `8080` | |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | for Web Push | | all three, or push is off. Subject is `mailto:you@…` or an https URL |
| `GEMINI_API_KEY` | only for `media.route = gemini_api` | | |
| `YTDLP_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH` | | on PATH | |

The `opencode` service needs `OPENCODE_SERVER_PASSWORD`, `MCP_TOKEN` and `API_INTERNAL_URL` (default `http://api:8080`).

## Generate secrets

Run once for each of `API_TOKEN`, `MCP_TOKEN` and `OPENCODE_SERVER_PASSWORD`:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

VAPID keys (the public key also goes to the web app as `NEXT_PUBLIC_VAPID_PUBLIC_KEY`):

```sh
pnpm --filter @thirdeye/api exec web-push generate-vapid-keys
```

Changing the VAPID keys invalidates existing push subscriptions.

## Deploy the split setup

`docker-compose.yml` at the repo root builds `api` and `opencode` (images in `docker/`).

1. Set the variables above on the resource.
2. Give the domain to the `api` service, port 8080. **Do not give `opencode` a domain or publish its port.**
3. After the first start, connect accounts from the app's Settings:
   - ChatGPT: pick **"ChatGPT Pro/Plus (headless)"**. The "browser" option redirects to the server's own localhost and cannot finish from your PC.
   - Google (Antigravity): open the link, sign in, then paste the whole `http://localhost:51121/oauth-callback?...` address (the page will not load; that is expected) as the code.
   - OpenRouter (the fallback model): paste an API key.

Volumes: `home-data` (database), `vault` (the second brain), `opencode-data` (logins, sessions), `opencode-config` (plugin accounts), `opencode-cache` (downloaded plugins). **Back up `home-data` and `vault`.**

The vault is seeded from the repo **only while `/vault/AGENTS.md` does not exist**, and existing files are never overwritten. Later changes to `vault/` in the repo (including `opencode.json` and the agent files) must be copied to the server by hand.

## Behaviour clients rely on

All errors are JSON: `{ "error": "…" }`. Bodies are limited to 2 MB (30 MB for chat messages).

**Dates.** Input is ISO 8601. Without an offset it is read in the `timezone` setting. A bare `due_at` date means 23:59:59 that day; a bare `remind_at` date means 09:00. Everything is stored and returned as UTC.

**Today.** `overdue` = due before the local day started; `today` = due during the local day (even if the time has passed); `upcoming_reminders` = unsent, within 7 days.

**Reminders.** Changing `remind_at` re-arms it. Done to-dos never remind. If every push attempt fails, it is retried for an hour. `/reminders/due` also lists reminders sent in the last 15 minutes, so pollers must remember what they already showed (`id` + `remind_at`).

**Push payload** (JSON the service worker receives): `{ title, body, url: "/todos?id=<id>", tag: "todo-<id>", todo_id }`.

**Library.** Adding a link that is already there returns the existing item (and re-queues it if it had failed). Retry is refused (409) while the item is being processed.

**Chat.**
- `POST …/messages` answers 202. Messages to one session are sent one after another.
- Each message ends with exactly one `done` or one `error` event.
- `tool` events carry a tool name. The same type announces a fallback retry (`"<model> failed: … Retrying with <model>."`) and refused permissions (`"permission denied: …"`).
- If a failed first attempt had already streamed text, reload the messages on `done`.
- `/chat/events` is one stream for all sessions, with a comment heartbeat every 15 s. It needs the Bearer header, so the browser goes through the web app's proxy.
- File attachments are `data:` or `https:` URLs.

**Providers.** `models` is filled only for connected providers. The position of an entry in `auth_methods[id]` is the `method` number for `oauth/start`. For `auto` sign-ins, `oauth/finish` stays open until the person approves (up to 10 minutes); calling it again meanwhile waits on the same attempt. OpenCode reloads after a credential change, once no agent is busy.

## How the OpenCode bridge works

Verified against a real `opencode` 1.19.6 server (with a fake model behind it). Uses the SDK's `v2` client.

- Prompts use the synchronous `POST /session/{id}/message`, so success or failure is known per attempt. A model error arrives as `info.error`; an unknown model is a bare 500 whose reason comes from the `session.error` event.
- Text streams as `message.part.delta` events. Reasoning streams the same way, so only parts announced as `text` are forwarded.
- A model that OpenCode keeps retrying (rate limits) is aborted after 3 retries so the fallback can take over.
- Permission prompts are rejected automatically: nobody can answer them.
- Library extraction runs with all tools switched off, because the source is untrusted. OpenCode remembers that switch on the session, so it uses a throwaway session.
- Credential changes need `POST /global/dispose` before `/config/providers` shows them.
