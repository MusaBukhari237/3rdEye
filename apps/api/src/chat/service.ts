import type { AgentName, ChatContext, ChatMessage, ChatSession } from "@thirdeye/contract";
import type { Db } from "../db/index.js";
import { errorMessage, HttpError, notFound } from "../errors.js";
import type { Logger } from "../log.js";
import {
  OpencodeError,
  type MessageWithParts,
  type OpencodeApi,
  type PromptPartInput,
} from "../opencode/api.js";
import type { EventHub } from "../opencode/events.js";
import { ensureHomeMcp } from "../opencode/mcp.js";
import { runPrompt } from "../opencode/prompt.js";
import { addChatSession, chatSessionAgent, chatSessionAgents, removeChatSession } from "../repo/chatSessions.js";
import { getSettings, ownerInstruction } from "../repo/settings.js";

export interface ChatInput {
  context?: ChatContext;
  model?: string;
  effort?: "low" | "medium" | "high";
  text: string;
  files?: { mime: string; url: string }[];
}

const RETRY_NOTE =
  "(The previous attempt at this message failed part-way. Check what has already been done before repeating any action.)";

export class ChatService {
  /** One send at a time per session, so each retry sees only its own attempt. */
  private readonly queues = new Map<string, Promise<void>>();

  constructor(
    private readonly deps: { db: Db; api: OpencodeApi; events: EventHub; logger: Logger; timeoutMs?: number; readRules?: () => string | undefined },
  ) {}

  async listSessions(): Promise<ChatSession[]> {
    const agents = chatSessionAgents(this.deps.db);
    if (agents.size === 0) return [];
    const sessions = await this.deps.api.listSessions();
    return sessions
      .flatMap((session) => {
        const agent = agents.get(session.id);
        if (!agent) return [];
        return [{ id: session.id, title: session.title, agent, updated: new Date(session.time.updated).toISOString() }];
      })
      .sort((a, b) => b.updated.localeCompare(a.updated));
  }

  async createSession(agent: AgentName, title?: string): Promise<{ id: string }> {
    // Without a title OpenCode names the session from the first message.
    const session = await this.deps.api.createSession(title);
    addChatSession(this.deps.db, session.id, agent);
    return { id: session.id };
  }

  async messages(sessionID: string): Promise<ChatMessage[]> {
    this.agentOf(sessionID);
    try {
      return simplifyMessages(await this.deps.api.messages(sessionID));
    } catch (error) {
      if (error instanceof OpencodeError && error.status === 404) throw notFound("Chat session");
      throw error;
    }
  }

  /** Accept a message; the reply arrives on the event stream. */
  send(sessionID: string, input: ChatInput): void {
    this.agentOf(sessionID);
    const previous = this.queues.get(sessionID) ?? Promise.resolve();
    const next = previous
      .then(() => this.deliver(sessionID, input))
      .catch((error) => {
        this.deps.logger.error(`Chat ${sessionID} failed`, error);
        this.deps.events.emit({ session_id: sessionID, type: "error", text: errorMessage(error) });
      })
      .finally(() => {
        if (this.queues.get(sessionID) === next) this.queues.delete(sessionID);
      });
    this.queues.set(sessionID, next);
  }

  /** Resolves when nothing is being sent to this session (used by tests). */
  idle(sessionID: string): Promise<void> {
    return this.queues.get(sessionID) ?? Promise.resolve();
  }

  async idleAll(): Promise<void> {
    await Promise.all(this.queues.values());
  }

  async delete(sessionID: string): Promise<void> {
    this.agentOf(sessionID);
    // Forget it first so a send in progress sees it is gone and does not retry.
    const agent = chatSessionAgent(this.deps.db, sessionID)!;
    removeChatSession(this.deps.db, sessionID);
    try {
      await this.deps.api.abort(sessionID).catch(() => {});
      await this.deps.api.deleteSession(sessionID);
    } catch (error) {
      if (error instanceof OpencodeError && error.status === 404) return;
      addChatSession(this.deps.db, sessionID, agent);
      throw error;
    }
  }

  private agentOf(sessionID: string): AgentName {
    const agent = chatSessionAgent(this.deps.db, sessionID);
    if (!agent) throw notFound("Chat session");
    return agent;
  }

  /** Send with the agent's model; if that fails, once more with the fallback model. */
  private async deliver(sessionID: string, input: ChatInput): Promise<void> {
    const { db, api, events, logger } = this.deps;
    const agent = chatSessionAgent(db, sessionID);
    if (!agent) return; // deleted while queued
    const settings = getSettings(db);
    const primary = input.model ?? settings[`models.${agent}`];
    const fallback = settings["models.fallback"];

    const parts: PromptPartInput[] = [
      ...(input.context ? [{
        type: "text" as const, synthetic: true,
        text: `Current view (reference for this message): ${JSON.stringify(input.context)}`,
      }] : []),
      ...(input.text ? [{ type: "text" as const, text: input.text }] : []),
      ...(input.files ?? []).map((file) => ({ type: "file" as const, mime: file.mime, url: file.url })),
    ];
    await ensureHomeMcp(api, logger);
    const before = await this.messageIds(sessionID);
    const system = [ownerInstruction(settings), this.deps.readRules?.()].filter(Boolean).join("\n");
    const send = (model: string, promptParts: PromptPartInput[]) =>
      runPrompt({
        api,
        events,
        sessionID,
        agent,
        model,
        parts: promptParts,
        variant: input.effort,
        system,
        timeoutMs: this.deps.timeoutMs,
      });
    const finish = () => events.emit({ session_id: sessionID, type: "done" });

    let firstFailure: string;
    try {
      await send(primary, parts);
      await this.collectToolChanges(sessionID, before);
      return finish();
    } catch (error) {
      if (!chatSessionAgent(db, sessionID)) return;
      firstFailure = errorMessage(error);
    }

    logger.warn(`Chat ${sessionID}: ${primary} failed (${firstFailure}); retrying with ${fallback}`);
    events.emit({
      session_id: sessionID,
      type: "tool",
      text: `${primary} failed: ${firstFailure}. Retrying with ${fallback}.`,
    });
    const actedAlready = await this.discardFailedAttempt(sessionID, before);
    const retryParts: PromptPartInput[] = actedAlready
      ? [...parts, { type: "text", text: RETRY_NOTE, synthetic: true }]
      : parts;

    try {
      await send(fallback, retryParts);
      await this.collectToolChanges(sessionID, before);
      finish();
    } catch (error) {
      if (!chatSessionAgent(db, sessionID)) return;
      events.emit({
        session_id: sessionID,
        type: "error",
        text: `${primary} failed: ${firstFailure}. Fallback ${fallback} failed too: ${errorMessage(error)}`,
      });
    }
  }

  private async messageIds(sessionID: string): Promise<Set<string> | null> {
    try {
      return new Set((await this.deps.api.messages(sessionID)).map((m) => m.info.id));
    } catch (error) {
      if (error instanceof OpencodeError && error.status === 404) {
        throw new HttpError(404, "This chat no longer exists in OpenCode");
      }
      return null;
    }
  }

  /** Recover receipts from the message log if the upstream event stream missed a tool result. */
  private async collectToolChanges(sessionID: string, before: Set<string> | null): Promise<void> {
    if (!before) return;
    try {
      const messages = await this.deps.api.messages(sessionID);
      for (const message of messages) {
        if (before.has(message.info.id)) continue;
        for (const part of message.parts) this.deps.events.noteToolResult(sessionID, part);
      }
    } catch (error) {
      this.deps.logger.warn(`Could not recover chat activity: ${errorMessage(error)}`);
    }
  }

  /**
   * Remove the failed attempt's messages so the history does not show the question twice. If it
   * already ran tools (say, added a to-do) keep everything so the retry does not repeat it.
   * Returns true in that case.
   */
  private async discardFailedAttempt(sessionID: string, before: Set<string> | null): Promise<boolean> {
    if (!before) return false;
    try {
      const added = (await this.deps.api.messages(sessionID)).filter((m) => !before.has(m.info.id));
      const acted = added.some((m) => m.parts.some((p) => p.type === "tool" && p.state.status === "completed"));
      if (acted) {
        for (const message of added) {
          for (const part of message.parts) this.deps.events.noteToolResult(sessionID, part);
        }
        return true;
      }
      for (const message of added.reverse()) await this.deps.api.deleteMessage(sessionID, message.info.id);
    } catch (error) {
      this.deps.logger.warn(`Could not tidy up a failed attempt: ${errorMessage(error)}`);
    }
    return false;
  }
}

/** OpenCode messages reduced to what the UI shows. Reasoning and internal bookkeeping parts are dropped. */
export function simplifyMessages(messages: MessageWithParts[]): ChatMessage[] {
  return messages.flatMap(({ info, parts }) => {
    const text: string[] = [];
    const shown: unknown[] = [];
    for (const part of parts) {
      if (part.type === "text") {
        if (part.synthetic || part.ignored || !part.text) continue;
        text.push(part.text);
        shown.push({ type: "text", text: part.text });
      } else if (part.type === "file") {
        // Attachments can be many megabytes as data: URLs; the list does not need the bytes.
        const url = part.url.startsWith("data:") ? undefined : part.url;
        shown.push({ type: "file", mime: part.mime, filename: part.filename, url });
      } else if (part.type === "tool") {
        const state = part.state as { status: string; title?: string; error?: string };
        shown.push({ type: "tool", tool: part.tool, status: state.status, title: state.title, error: state.error });
      }
    }
    if (info.role === "assistant" && info.error) {
      const message = (info.error.data as { message?: string } | undefined)?.message ?? info.error.name;
      shown.push({ type: "error", text: message });
      if (text.length === 0) text.push(`Error: ${message}`);
    }
    if (shown.length === 0) return [];
    return [{ id: info.id, role: info.role, text: text.join("\n\n"), parts: shown }];
  });
}
