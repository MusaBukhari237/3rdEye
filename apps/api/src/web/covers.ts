import type { Todo } from "@thirdeye/contract";
import { parseHTML } from "linkedom";
import type { Db } from "../db/index.js";
import { imageType, MAX_FILE_BYTES, saveFile } from "../repo/files.js";
import { detectPlatform } from "./platform.js";
import { fetchPage } from "./web.js";

export function todoLink(todo: Pick<Todo, "title" | "description" | "gist">): string | undefined {
  return [todo.title, todo.description, todo.gist].join("\n").match(/https?:\/\/[^\s<>"']+/i)?.[0]
    ?.replace(/[\])},.!;]+$/, "");
}

function youtubeThumbnail(url: URL): string | undefined {
  const host = url.hostname.replace(/\.$/, "");
  const segments = url.pathname.split("/").filter(Boolean);
  const id = host === "youtu.be" || host.endsWith(".youtu.be") ? segments[0] :
    url.searchParams.get("v") ?? (["shorts", "embed", "live", "v"].includes(segments[0] ?? "") ? segments[1] : undefined);
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : undefined;
}

export async function fetchLinkImage(link: string, fetch = fetchPage): Promise<Buffer | undefined> {
  const url = new URL(link);
  let image = detectPlatform(url.href) === "youtube" ? youtubeThumbnail(url) : undefined;
  if (!image) {
    const page = await fetch(url.href, { maxBytes: 2 * 1024 * 1024, timeoutMs: 12_000 });
    if (imageType(page.body)) return page.body;
    const { document } = parseHTML(page.body.toString("utf8"));
    const meta = document.querySelector('meta[property="og:image:secure_url"],meta[property="og:image"],meta[name="og:image"]');
    const src = meta?.getAttribute("content")?.trim();
    if (!src) return;
    image = new URL(src, page.url).href;
  }
  const fetched = await fetch(image, { maxBytes: MAX_FILE_BYTES, timeoutMs: 12_000 });
  return imageType(fetched.body) ? fetched.body : undefined;
}

export class TodoCovers {
  private readonly pending = new Set<string>();
  private readonly active = new Map<string, Promise<void>>();
  private stopped = false;

  constructor(
    private readonly db: Db,
    private readonly fetchImage = fetchLinkImage,
    private readonly onChanged?: () => void,
  ) {}

  schedule(todo: Todo): void {
    if (this.stopped || todo.cover.startsWith("/files/") || !todoLink(todo)) return;
    // Bound outbound concurrency when a large set of to-dos is edited.
    this.pending.add(todo.id);
    this.pump();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.pending.clear();
    await Promise.all(this.active.values());
  }

  private pump(): void {
    for (const id of this.pending) {
      if (this.active.size >= 3) break;
      if (this.active.has(id)) continue;
      this.pending.delete(id);
      const job = this.fill(id).catch(() => {
        // A link preview is optional. Retain existing art on any network or image error.
      }).finally(() => {
        this.active.delete(id);
        this.pump();
      });
      this.active.set(id, job);
    }
  }

  private read(id: string) {
    return this.db.prepare("SELECT title, gist, description, cover, link_cover, revision FROM todos WHERE id = ?").get(id) as
      (Pick<Todo, "title" | "gist" | "description" | "cover"> & { link_cover: string; revision: number }) | undefined;
  }

  private async fill(id: string): Promise<void> {
    const original = this.read(id);
    if (!original || original.link_cover.startsWith("/files/") || original.cover.startsWith("/files/")) return;
    const url = todoLink(original);
    if (!url) return;
    const data = await this.fetchImage(url);
    if (!data || this.stopped) return;
    const changed = this.db.transaction(() => {
      const current = this.read(id);
      if (!current || current.revision !== original.revision || current.cover !== original.cover
        || current.link_cover.startsWith("/files/") || todoLink(current) !== url) return false;
      const cover = saveFile(this.db, data);
      const thumb = JSON.stringify({ kind: "image", url: cover });
      this.db.prepare("UPDATE todos SET link_cover = ?, thumb = ? WHERE id = ?").run(cover, thumb, id);
      // A completion during the fetch copied the same link to its next occurrence.
      this.db.prepare(
        "UPDATE todos SET link_cover = ?, thumb = ? WHERE repeat_parent = ? AND revision = 0 AND link_cover NOT LIKE '/files/%'",
      ).run(cover, thumb, id);
      return true;
    })();
    if (changed) this.onChanged?.();
  }
}
