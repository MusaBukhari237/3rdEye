/**
 * Turns queued links into filed knowledge, one at a time:
 * downloading → analyzing (media model reads the source) → filing (Library agent writes the notes).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LibraryItem, Settings } from "@thirdeye/contract";
import type { Db } from "../db/index.js";
import { errorMessage } from "../errors.js";
import type { Logger } from "../log.js";
import type { OpencodeApi, PromptPartInput } from "../opencode/api.js";
import type { EventHub } from "../opencode/events.js";
import { ensureHomeMcp } from "../opencode/mcp.js";
import { replyText, runPrompt } from "../opencode/prompt.js";
import {
  claimNextQueued,
  getLibraryItem,
  hasQueued,
  libraryTree,
  recoverInterrupted,
  updateLibraryItem,
} from "../repo/library.js";
import { getSettings, ownerInstruction, ownerName } from "../repo/settings.js";
import { wallClock } from "../time.js";
import type { GeminiExtractor, GeminiSource } from "./gemini.js";
import { mediaMime, removeMedia, type MediaTools } from "./media.js";
import {
  ContentUnavailableError,
  extractionPrompt,
  filingPrompt,
  parseExtraction,
  REPAIR_PROMPT,
  type Extraction,
} from "./prompts.js";
import { assertPublicUrl, fetchPage, readableText } from "./web.js";

const MAX_PAGE_BYTES = 20 * 1024 * 1024;
const MAX_PDF_BYTES_GEMINI = 50 * 1024 * 1024;
const POLL_MS = 15_000;
const EXTRACT_TIMEOUT_MS = 20 * 60_000;
const FILING_TIMEOUT_MS = 20 * 60_000;

interface Prepared {
  source: GeminiSource;
  metadata?: { title?: string; uploader?: string; description?: string };
  pageText?: string;
}

export interface LibraryWorkerDeps {
  db: Db;
  api: OpencodeApi;
  events: EventHub;
  dataDir: string;
  media: MediaTools;
  /** null when GEMINI_API_KEY is not set. */
  gemini: GeminiExtractor | null;
  logger: Logger;
  fetchPage?: typeof fetchPage;
  checkUrl?: typeof assertPublicUrl;
  pollMs?: number;
  readRules?: () => string | undefined;
}

export class LibraryWorker {
  private timer: NodeJS.Timeout | null = null;
  private draining: Promise<void> | null = null;
  private stopped = false;

  constructor(private readonly deps: LibraryWorkerDeps) {}

  private get mediaDir(): string {
    return path.join(this.deps.dataDir, "media");
  }

  /** Resume whatever a restart interrupted, then watch the queue. */
  start(): void {
    this.stopped = false;
    recoverInterrupted(this.deps.db);
    this.timer = setInterval(() => this.kick(), this.deps.pollMs ?? POLL_MS);
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  idle(): Promise<void> {
    return this.draining ?? Promise.resolve();
  }

  /** Look at the queue now. Safe to call at any time: only one item is ever processed. */
  kick(): void {
    if (this.stopped) return;
    void this.drain().catch((error) => this.deps.logger.error("Library worker failed", error));
  }

  /** Process queued items until none are left. Calls made while that is happening share it. */
  drain(): Promise<void> {
    // `finally` runs after the assignment even when the queue is empty and the loop ends at once.
    this.draining ??= this.processQueue().finally(() => (this.draining = null));
    return this.draining;
  }

  private async processQueue(): Promise<void> {
    while (!this.stopped && hasQueued(this.deps.db)) {
      // Every item needs OpenCode. While it is starting or down, leave the queue alone.
      if (!(await this.deps.api.health())) return;
      const item = claimNextQueued(this.deps.db);
      if (!item) return;
      await this.process(item);
    }
  }

  private async process(item: LibraryItem): Promise<void> {
    const { db, logger } = this.deps;
    logger.info(`Library ${item.id}: processing ${item.url}`);
    try {
      const settings = getSettings(db);
      const prepared = await this.prepare(item, settings);

      let current = updateLibraryItem(db, item.id, { status: "analyzing" });
      const extraction = await this.analyze(current, prepared, settings);
      current = updateLibraryItem(db, item.id, {
        status: "filing",
        title: extraction.title || prepared.metadata?.title || "",
        summary: extraction.summary,
        // Cleared so only what the agent reports during this run counts as filed.
        department: "",
        category: "",
        topic: "",
        note_path: "",
      });

      await this.file(current, extraction, settings);
      await removeMedia(this.mediaDir, item.id);
      logger.info(`Library ${item.id}: done`);
    } catch (error) {
      if (this.stopped) return; // shutting down: recovery re-queues it on the next start
      const message = errorMessage(error).slice(0, 2000);
      logger.warn(`Library ${item.id} failed: ${message}`);
      updateLibraryItem(db, item.id, { status: "failed", error: message });
    }
  }

  /** The downloading step: get the content into a form the model can take. */
  private async prepare(item: LibraryItem, settings: Settings): Promise<Prepared> {
    // The model watches YouTube from the link itself.
    if (item.platform === "youtube") return { source: { kind: "youtube", url: item.url } };
    if (item.platform !== "web" && item.platform !== "pdf") return this.download(item, settings);

    const maxBytes =
      item.platform === "pdf" && settings["media.route"] === "gemini_api" ? MAX_PDF_BYTES_GEMINI : MAX_PAGE_BYTES;
    const page = await (this.deps.fetchPage ?? fetchPage)(item.url, { maxBytes });

    if (page.contentType.startsWith("video/") || page.contentType.startsWith("audio/")) {
      updateLibraryItem(this.deps.db, item.id, { platform: "other" });
      return this.download({ ...item, platform: "other" }, settings);
    }
    if (page.contentType === "application/pdf" || page.body.subarray(0, 5).toString("latin1") === "%PDF-") {
      updateLibraryItem(this.deps.db, item.id, { platform: "pdf" });
      await mkdir(this.mediaDir, { recursive: true });
      const file = path.join(this.mediaDir, `${item.id}.pdf`);
      await writeFile(file, page.body);
      return { source: { kind: "file", path: file, mime: "application/pdf" } };
    }
    if (item.platform === "pdf") updateLibraryItem(this.deps.db, item.id, { platform: "web" });
    const readable = readableText(page);
    return {
      source: { kind: "text" },
      pageText: readable.text,
      metadata: { title: readable.title, uploader: readable.author },
    };
  }

  private async download(item: LibraryItem, settings: Settings): Promise<Prepared> {
    await (this.deps.checkUrl ?? assertPublicUrl)(new URL(item.url));
    const download = await this.deps.media.download(item.url, {
      dir: this.mediaDir,
      id: item.id,
      cookies: settings["instagram.cookies"],
    });
    const file = await this.deps.media.fit(download.path);
    if (!mediaMime(file.path)) throw new Error(`Unsupported media file: ${path.basename(file.path)}`);
    return {
      source: { kind: "file", path: file.path, mime: file.mime },
      metadata: { title: download.title, uploader: download.uploader, description: download.description },
    };
  }

  private async analyze(item: LibraryItem, prepared: Prepared, settings: Settings): Promise<Extraction> {
    const prompt = extractionPrompt({
      item,
      metadata: prepared.metadata,
      pageText: prepared.pageText,
      tree: libraryTree(this.deps.db),
      owner: ownerName(settings),
    });

    if (settings["media.route"] === "gemini_api") {
      const { gemini } = this.deps;
      if (!gemini) throw new Error("media.route is gemini_api but GEMINI_API_KEY is not set on the server");
      const request = { model: String(settings["models.media_api"]), prompt, source: prepared.source };
      const reply = await gemini.extract(request);
      try {
        return parseExtraction(reply);
      } catch (error) {
        if (error instanceof ContentUnavailableError) throw error;
        return parseExtraction(await gemini.extract(request));
      }
    }

    const parts: PromptPartInput[] = [{ type: "text", text: prompt }];
    const { source } = prepared;
    if (source.kind === "youtube") {
      // The link is also in the text; as a file part Google receives it as video to watch.
      parts.push({ type: "file", mime: "video/mp4", url: source.url });
    } else if (source.kind === "file") {
      const data = (await readFile(source.path)).toString("base64");
      parts.push({
        type: "file",
        mime: source.mime,
        filename: path.basename(source.path),
        url: `data:${source.mime};base64,${data}`,
      });
    }

    try {
      return await this.extractWithModel(item, parts, settings);
    } catch (error) {
      if (error instanceof ContentUnavailableError && source.kind !== "youtube") throw error;
      // The media model could not take the video (no video support, no balance, not signed in…).
      // Fall back to the captions/transcript as text, which any model can read.
      this.deps.logger.warn(`Library ${item.id}: media model failed (${errorMessage(error)}); trying captions`);
      const captions = await this.deps.media
        .captions(item.url, { dir: this.mediaDir, id: item.id, cookies: settings["instagram.cookies"] })
        .catch(() => null);
      if (!captions) throw new Error(friendlyMediaError(errorMessage(error)));
      const textPrompt = extractionPrompt({
        item,
        metadata: { title: captions.title, uploader: captions.uploader, description: captions.description },
        pageText: captions.text
          ? `Transcript from the video's captions (timestamps in [mm:ss]):
${captions.text}`
          : "(No captions available: use the caption/description above.)",
        tree: libraryTree(this.deps.db),
        owner: ownerName(settings),
      });
      return this.extractWithModel(item, [{ type: "text", text: textPrompt }], settings, settings["models.library"]);
    }
  }

  private extractWithModel(
    item: LibraryItem,
    parts: PromptPartInput[],
    settings: Settings,
    model: string = settings["models.media"],
  ): Promise<Extraction> {
    return this.inSession(`Library extract: ${item.url}`, async (sessionID) => {
      const ask = (promptParts: PromptPartInput[]) =>
        runPrompt({
          api: this.deps.api,
          events: this.deps.events,
          sessionID,
          agent: "library",
          system: [ownerInstruction(settings), this.deps.readRules?.()].filter(Boolean).join("\n"),
          model,
          parts: promptParts,
          // Outside content must not be able to make the model act on anything.
          tools: { "*": false },
          timeoutMs: EXTRACT_TIMEOUT_MS,
        });
      const reply = replyText(await ask(parts));
      try {
        return parseExtraction(reply);
      } catch (error) {
        if (error instanceof ContentUnavailableError) throw error;
        return parseExtraction(replyText(await ask([{ type: "text", text: REPAIR_PROMPT }])));
      }
    });
  }

  /** The Library agent writes the vault notes and reports back through the `library_update` MCP tool. */
  private async file(item: LibraryItem, extraction: Extraction, settings: Settings): Promise<void> {
    const { db, api, events, logger } = this.deps;
    await ensureHomeMcp(api, logger);
    const day = wallClock(new Date(), settings.timezone);
    const today = `${day.year}-${String(day.month).padStart(2, "0")}-${String(day.day).padStart(2, "0")}`;
    const prompt = filingPrompt(item, extraction, today);

    let reply = "";
    try {
      await this.inSession(`Library filing: ${item.title || item.url}`, async (sessionID) => {
        const ask = async (model: string, text: string) => {
          const message = await runPrompt({
            api,
            events,
            sessionID,
            agent: "library",
            model,
            system: [ownerInstruction(settings), this.deps.readRules?.()].filter(Boolean).join("\n"),
            parts: [{ type: "text", text }],
            timeoutMs: FILING_TIMEOUT_MS,
          });
          reply = replyText(message);
        };
        try {
          await ask(settings["models.library"], prompt);
        } catch (error) {
          logger.warn(`Library ${item.id}: filing failed (${errorMessage(error)}); trying the fallback model`);
          await ask(
            settings["models.fallback"],
            `An earlier attempt failed part-way. Check what is already written and finish the job.\n\n${prompt}`,
          );
        }
      });
    } catch (error) {
      // The agent may have finished the job before the model call broke.
      if (getLibraryItem(db, item.id).status !== "done") throw error;
    }

    const result = getLibraryItem(db, item.id);
    if (result.status === "done") return;
    if (result.status === "failed") throw new Error(result.error || "The Library agent could not file this source");
    if (result.note_path && result.department) {
      updateLibraryItem(db, item.id, { status: "done" });
      return;
    }
    throw new Error(
      `The Library agent finished without reporting the filed note. Its reply: ${reply.slice(0, 500) || "(empty)"}`,
    );
  }

  /** Run `work` in a fresh OpenCode session and delete the session afterwards. */
  private async inSession<T>(title: string, work: (sessionID: string) => Promise<T>): Promise<T> {
    const session = await this.deps.api.createSession(title);
    try {
      return await work(session.id);
    } finally {
      await this.deps.api
        .deleteSession(session.id)
        .catch((error) => this.deps.logger.warn(`Could not delete session ${session.id}: ${errorMessage(error)}`));
    }
  }
}

/** Say what to do, in plain words, when no model could watch the source. */
export function friendlyMediaError(raw: string): string {
  const tips =
    "To watch videos, sign in with Google (Antigravity) in Settings → Accounts and set Media to Gemini, or add a Gemini API key, or top up OpenRouter to at least $1.";
  if (/balance|credits|402/i.test(raw)) return `OpenRouter needs at least $1 balance for video. ${tips}`;
  if (/not supported|functionality|modalit/i.test(raw)) return `The Media model can't watch video and this item has no captions. ${tips}`;
  if (/model not found|ProviderModelNotFound/i.test(raw)) return `The Media model isn't available (account not connected?). ${tips}`;
  return `${raw.slice(0, 300)} ${tips}`;
}
