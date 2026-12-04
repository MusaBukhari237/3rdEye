# 3rdEye: web app

Next.js 15 UI for 3rdEye: Today, To-dos, Capture, Library, Chat and Settings. Installable as a PWA, with reminders.
The API contract is in [`docs/ARCHITECTURE.md`](../../docs/ARCHITECTURE.md).

## Run it locally

```sh
pnpm install                      # from the repository root
pnpm --filter @thirdeye/web dev       # http://localhost:3000, password: dev
```

With no `API_URL`, a built-in mock serves the whole API ([`lib/mock.ts`](lib/mock.ts)). It keeps data in memory and
resets on restart. In the mock, a Library link containing `fail` fails, Google sign-in accepts any code, and OpenAI
sign-in connects by itself.

To use a real API, copy `.env.example` to `.env.local` and fill it in.

| Command | What it does |
|---|---|
| `pnpm --filter @thirdeye/web dev` | Dev server |
| `pnpm --filter @thirdeye/web build` / `start` | Production build and server |
| `pnpm --filter @thirdeye/web typecheck` | Route types + TypeScript |
| `pnpm --filter @thirdeye/web test` | Vitest |
| `pnpm --filter @thirdeye/web icons` | Rebuild the PNG icons from `public/icon.svg` |
| `pnpm --filter @thirdeye/web hash-password` | Make `APP_PASSWORD_HASH` |

## Environment variables

| Name | Needed in production | Meaning |
|---|---|---|
| `API_URL` | yes | Base URL of `apps/api`, for example `https://api.example.com`. Unset in dev = mock. Unset in production = every API call answers 503. |
| `API_TOKEN` | yes | Same value as the API's `API_TOKEN`. Server side only. |
| `APP_PASSWORD_HASH` | yes | bcrypt hash of the login password. Unset in dev = the password is `dev`. Unset in production = nobody can log in. |
| `SESSION_SECRET` | yes | Signs the session cookie. At least 32 characters in production. Changing it logs every device out. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | for push | Public half of the API's VAPID key pair. It is built into the app, so redeploy after changing it. If unset, the app asks the API for the key. |

Never give the first four a `NEXT_PUBLIC_` prefix.

### Password hash

```sh
node apps/web/scripts/hash-password.mjs
```

It asks for the password twice (hidden) and prints two forms:

- **Vercel:** paste the hash as it is.
- **`.env` files:** use the printed line with `\$`. Next.js expands a bare `$`, which silently breaks the hash.

### Session secret

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

## Deploy on Vercel

1. Import the repository and set **Root Directory** to `apps/web`.
2. Keep "Include source files outside of the Root Directory" on, so `packages/contract` and the lockfile are there.
3. Framework preset: Next.js. Build and install commands: defaults (pnpm is read from the root `package.json`).
4. Add the environment variables above, then deploy.

Chat streaming and automatic OAuth sign-in run inside a function limited to 300 seconds (`maxDuration` in the proxy
route). The browser reconnects the chat stream by itself and reloads the messages.

## How it works

- **Login:** one password, checked on the server. It sets an httpOnly, SameSite=Lax cookie (secure in production)
  signed for 30 days. `middleware.ts` protects everything except `/login`, the manifest, the icons and `sw.js`.
  Ten wrong passwords from one address pause logins from it for 15 minutes (counted per server instance).
- **Proxy:** the browser only calls `/api/proxy/*`. The route checks the session, refuses cross-site writes, adds
  `Authorization: Bearer API_TOKEN` and streams the answer back. An API `401` is reported as `502`, so a wrong
  token does not look like a logout.
- **Reminders:** with Web Push (`public/sw.js`), notifications arrive when the app is closed. Without it (some desktop
  wrappers), the open app checks every minute and uses `window.__TAURI__` if present. It also looks at reminders
  from the last 10 minutes, in case the API marked them as sent before the app asked.
- **Times:** stored as ISO UTC, shown and typed in the settings time zone. A due time of 23:59 means "that day".

## What the app expects from the API

- `POST /chat/sessions/:id/messages` answers 202 and sends text through `GET /chat/events` as **incremental** `delta`
  events, then `done`. For `tool` events, `text` is the label shown on the chip.
- Saved messages list tools as `parts: [{ type: "tool", tool | name | text }]`.
- Provider model ids come without the provider prefix; settings store `providerId/modelId`.
- OAuth `method` is the index in `auth_methods[providerId]`.
- Changing `remind_at` re-arms the reminder (the app also sends `reminded_at: null`).
- Push payload: a to-do, `{ todo }`, or `{ title, body?, id | todo_id | tag }`.
- Errors are JSON `{ error: string }`.
