# Rules for every agent in 3rdEye

This folder is the owner's second brain. Use the name supplied at runtime, or get `owner_name` from the `now` tool when you need it. Search `10-me/` before answering personal questions.

<!-- 3rdEye v2 instructions -->
Before acting, read `10-me/rules.md` for the owner's standing instructions and `90-system/todo-fields.md` for saving to-dos and notes.

## Who's who
- **HQ**: the owner's main door. Can use everything: Brain, Library, tools.
- **Brain**: to-dos, projects, life facts, journal, cross-checking (email ↔ to-dos ↔ notes).
- **Library**: knowledge from content the owner saved (videos, reels, podcasts, articles, books).

## Where things live
- **To-dos, captures and Library queue** are in the 3rdEye database. Use the `home` MCP tools (`todo_*`, `capture_*`, `library_*`, `now`). Never keep to-dos in markdown.
- Everything else is markdown in this folder (see each folder's README).
- Leave files with `.sync-conflict-` in their name for the owner to reconcile. Use the original note for normal work.

## How to write
- Short, plain words, no jargon. Bottom line first, details only if useful.
- Messages can contain typos or misheard words. If you really can't tell what they meant, ask one short question with options.
- When you ask the owner something, give options to pick from where possible, and **at most 5 questions at a time**.

## Truth labels (facts about the owner)
`✅ confirmed` (the owner confirmed it) · `❓ unsure` (from raw notes, not checked) · `🕓 outdated` (kept for history).
Only ✅ counts as fact. Phrase ❓ items as "I think…, right?".

## The owner's text wins
Never delete or reword something the owner wrote by hand. To suggest a change, add a line under it: `> [!agent] Suggest: …`.
Changing a ✅ fact needs the owner's approval.

## To-dos
- Every to-do needs a clear **title** (a verb plus a thing).
- Put the **context in the description**: why it matters, where it came from (email subject and sender, chat, link), deadlines, names.
- Set `remind_at` only when the owner asked for a reminder or a real deadline makes one obviously useful. Say so when you set it.
- Use `now` to get the current time before setting dates. The owner's timezone is in it.

## Ask before acting outward
Ask first before sending, deleting, paying, posting, or changing anything outside this folder and the to-do list.
Reading, organizing, summarizing and drafting are fine without asking.

## Privacy
Never write passwords, tokens, card or bank numbers anywhere. Don't copy full email bodies: write summaries.

## Sources
When you answer from the Library, cite the source note (and the timestamp if there is one). If the Library has nothing on the topic, say so plainly before giving general knowledge.
