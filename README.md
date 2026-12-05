<p align="center">
  <img src="assets/icon-1024.png" width="128" alt="3rdEye">
</p>

<h1 align="center">3rdEye</h1>

<p align="center">
  Your to-dos, your memory and your AI agents in one place, on your own machine.
</p>

<p align="center">
  <a href="https://github.com/MusaBukhari237/3rdEye/releases/latest">Download for Windows</a> ·
  <a href="#run-it-on-a-server">Run it on a server</a> ·
  <a href="#how-it-works">How it works</a>
</p>

![Today](docs/images/today-dark.webp)

You forget why you wrote a to-do down. 3rdEye doesn't. Every to-do gets a picture and one line that says why it matters, and agents that know your notes keep the list honest.

## What it does

**To-dos you recognise at a glance.** Each one is a picture: your own, the one from the page you linked, or one of 28 built-in illustrations. Look at them as a bento grid, a board or a list.

![Bento grid](docs/images/todos-bento.webp)

**A memory you own.** Notes are plain Markdown files in a folder, so the same folder opens in Obsidian. Browse them like pages, edit any block in place, and see how everything connects.

![Memory map](docs/images/memory-map.webp)

**An agent on every page.** Press `/` and say what you want in your own words. It tells you what it changed, and each change has its own Undo.

![Agent](docs/images/agent.webp)

**A heartbeat.** At the times you choose, an agent looks through your to-dos, notes and inboxes, and tells you what you missed. Text it reads from emails and notes is treated as information, never as instructions.

| | |
|---|---|
| ![Board](docs/images/todos-board.webp) | ![Detail](docs/images/todo-detail.webp) |
| ![Light theme](docs/images/today-light.webp) | ![Note](docs/images/memory-note.webp) |

Also: routines with streaks, reminders, a library that summarises links, dark and light themes with eight wallpapers, adjustable size, and a phone layout.

<p>
  <img src="docs/images/phone-today.webp" width="32%" alt="Today on a phone">
  <img src="docs/images/phone-todos.webp" width="32%" alt="To-dos on a phone">
  <img src="docs/images/phone-memory.webp" width="32%" alt="Memory on a phone">
</p>

## Run it on your PC

1. Download the installer from [Releases](https://github.com/MusaBukhari237/3rdEye/releases/latest) (Windows 10 and 11, 64-bit).
2. Start 3rdEye and choose **Run on this PC**.
3. Pick an AI: paste an API key, or use [Ollama](https://ollama.com) to keep everything on your machine. You can skip this; to-dos and notes work without AI.

The installer isn't code-signed yet, so Windows may show a warning the first time. Each release lists SHA-256 checksums.

## Run it on a server

You need Docker.

```bash
curl -O https://raw.githubusercontent.com/MusaBukhari237/3rdEye/main/compose.standalone.yml
docker compose -f compose.standalone.yml up -d
docker compose -f compose.standalone.yml logs   # shows the one-time setup code
```

Open `http://your-server-ip:4321`, enter the code, and choose a password.

To use that server from the desktop app, choose **Connect to my server** and type `your-server-ip:4321`.

> Plain `http://` sends your password and data unencrypted. On the open internet, put a reverse proxy with HTTPS (Caddy, Traefik, nginx) in front, or reach the server over a VPN such as Tailscale or WireGuard.

## Built-in tools

3rdEye ships with Mail, WhatsApp, Library, Loose ends, Calendar, Code watch, Bills and Focus. You can find their source in [`tools/`](tools/) and add them from **Tools** in 3rdEye. See the [tool developer guide](docs/TOOLS.md) to build your own.

## AI providers

OpenAI, OpenRouter, Google, Ollama, or any address that speaks the OpenAI chat format. Choose a model for each agent in Settings. What you ask, and the notes an agent reads to answer, go to the provider you pick. With Ollama nothing leaves your machine.

## How it works

| Part | What |
|---|---|
| `apps/web` | The interface. Next.js, TypeScript, Tailwind. |
| `apps/api` | Data, agents, reminders, heartbeat, email reading. Hono and SQLite. |
| `apps/standalone` | Runs both behind one port. This is what Docker and the desktop app start. |
| `apps/desktop` | The Windows app. Tauri. |
| `vault` | The starter notes a new install begins with. |

Your data is a SQLite file and a folder of Markdown. Every change to a note is kept in a history you can go back through. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Other AI tools can use the same memory: open the folder directly, or connect to the built-in MCP server.

## Develop

Node 22 and pnpm 10.

```bash
pnpm install
pnpm --filter @thirdeye/web dev     # sample data, no backend needed; password: dev
pnpm -r test
```

Found a bug or have an idea? [Open an issue](https://github.com/MusaBukhari237/3rdEye/issues). For security problems see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
