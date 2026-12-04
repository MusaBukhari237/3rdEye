import type { Activity, AgentName, ChatEvent } from "@thirdeye/contract";
import { errorMessage } from "../errors.js";
import type { Logger } from "../log.js";
import type { OpencodeApi, OpencodeEvent } from "./api.js";

/**
 * One upstream subscription to OpenCode's event stream, fanned out to every browser as ChatEvents.
 *
 * Shapes used (verified against opencode 1.19.6, each `{ type, properties }`):
 *   message.updated        { sessionID, info: { id, role, error? } }
 *   message.part.updated   { sessionID, part: { id, messageID, type: "text"|"reasoning"|"tool"|…,
 *                                                tool?, callID?, state?: { status } } }
 *   message.part.delta     { sessionID, messageID, partID, field: "text", delta }  (text AND reasoning)
 *   session.status         { sessionID, status: { type: "busy"|"idle"|"retry", attempt?, message?, next? } }
 *   session.idle           { sessionID }
 *   session.error          { sessionID?, error?: { name, data: { message } } }
 *   permission.asked       { id, sessionID, permission, patterns }
 *   question.asked         { id, sessionID }
 */

export interface Turn {
  /** Error messages OpenCode reported during this attempt, first one first. */
  readonly errors: string[];
  /** Called when OpenCode says it will retry the model request. `next` is when (ms since 1970), if it said so. */
  onRetry?: (attempt: number, message: string, next?: number) => void;
  /** Wait until the session's events have arrived through to "idle" (or give up after `timeoutMs`). */
  waitIdle(timeoutMs: number): Promise<void>;
  end(): void;
}

interface TurnState extends Turn {
  agent?: AgentName;
  sawBusy: boolean;
  idle: boolean;
  waiters: (() => void)[];
}

const WATCHDOG_MS = 45_000; // OpenCode sends a heartbeat every 10 s.
const MAX_BACKOFF_MS = 15_000;

export class EventHub {
  private readonly listeners = new Set<(event: ChatEvent) => void>();
  private readonly turns = new Map<string, TurnState>();
  /** partID → part type, to tell answer text apart from reasoning. */
  private readonly partTypes = new Map<string, { type: string; sessionID: string }>();
  private readonly roles = new Map<string, { role: string; sessionID: string }>();
  private readonly announcedTools = new Map<string, string>();
  /** Sessions this process sends prompts to: it reports how their turns end, not the upstream stream. */
  private readonly managed = new Set<string>();
  private connected = false;
  private running: AbortController | null = null;

  constructor(
    private readonly api: OpencodeApi,
    private readonly options: {
      isChatSession: (sessionID: string) => boolean;
      onActivity?: (sessionID: string, id: string, agent?: AgentName) => Activity | undefined;
      logger: Logger;
    },
  ) {}

  subscribe(listener: (event: ChatEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: ChatEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.options.logger.error("Chat event listener failed", error);
      }
    }
  }

  /**
   * From a session's first turn on, its upstream "done" and "error" are not forwarded: the caller
   * decides how each turn ended (it may retry with another model) and emits the final event itself.
   * OpenCode repeats "idle" after a failure, so this cannot be limited to the time a turn is open.
   */
  beginTurn(sessionID: string, agent?: string): Turn {
    const turns = this.turns;
    const hub = this;
    const state: TurnState = {
      errors: [],
      agent: agent === "hq" || agent === "brain" || agent === "library" ? agent : undefined,
      sawBusy: false,
      idle: false,
      waiters: [],
      waitIdle(timeoutMs) {
        // Without a live stream no "idle" can arrive.
        if (state.idle || !hub.connected) return Promise.resolve();
        return new Promise((resolve) => {
          const done = () => {
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(done, timeoutMs);
          state.waiters.push(done);
        });
      },
      end() {
        if (turns.get(sessionID) === state) turns.delete(sessionID);
        for (const waiter of state.waiters.splice(0)) waiter();
      },
    };
    turns.set(sessionID, state);
    if (this.options.isChatSession(sessionID)) this.managed.add(sessionID);
    return state;
  }

  /** Subscribe upstream and keep reconnecting until stop(). */
  start(): void {
    if (this.running) return;
    this.running = new AbortController();
    void this.run(this.running.signal);
  }

  stop(): void {
    this.running?.abort();
    this.running = null;
    this.connected = false;
  }

  private async run(stopped: AbortSignal): Promise<void> {
    let delay = 500;
    let reported = false;
    while (!stopped.aborted) {
      const attempt = new AbortController();
      const abort = () => attempt.abort();
      stopped.addEventListener("abort", abort);
      let watchdog = setTimeout(abort, WATCHDOG_MS);
      try {
        for await (const event of await this.api.subscribe(attempt.signal)) {
          clearTimeout(watchdog);
          watchdog = setTimeout(abort, WATCHDOG_MS);
          this.connected = true;
          reported = false;
          delay = 500;
          this.handle(event);
        }
      } catch (error) {
        if (!stopped.aborted && !reported) {
          this.options.logger.warn(`OpenCode event stream lost: ${errorMessage(error)}`);
          reported = true;
        }
      } finally {
        clearTimeout(watchdog);
        stopped.removeEventListener("abort", abort);
        attempt.abort();
        this.connected = false;
      }
      if (stopped.aborted) return;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        stopped.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
      });
      delay = Math.min(delay * 2, MAX_BACKOFF_MS);
    }
  }

  /** Translate one upstream event. Public for tests. */
  handle(event: OpencodeEvent): void {
    const props = (event.properties ?? {}) as Record<string, any>;
    const sessionID: string | undefined = props.sessionID ?? props.info?.sessionID ?? props.part?.sessionID;
    const forward = sessionID !== undefined && this.options.isChatSession(sessionID);
    const turn = sessionID ? this.turns.get(sessionID) : undefined;

    switch (event.type) {
      case "message.updated": {
        const info = props.info as { id: string; role: string } | undefined;
        if (info && sessionID) this.roles.set(info.id, { role: info.role, sessionID });
        break;
      }
      case "message.part.updated": {
        const part = props.part as {
          id: string;
          type: string;
          tool?: string;
          callID?: string;
          state?: { status: string; output?: string };
        };
        if (!sessionID) break;
        this.partTypes.set(part.id, { type: part.type, sessionID });
        if (part.type === "tool" && part.state && part.state.status !== "pending" && forward) {
          const key = part.callID ?? part.id;
          if (!this.announcedTools.has(key)) {
            this.announcedTools.set(key, sessionID);
            this.emit({ session_id: sessionID, type: "tool", text: part.tool });
          }
        }
        this.noteToolResult(sessionID, part);
        break;
      }
      case "message.part.delta": {
        const { partID, messageID, field, delta } = props;
        if (!forward || field !== "text" || !delta) break;
        // Reasoning also streams on field "text"; only parts known to be answer text are forwarded.
        if (this.partTypes.get(partID)?.type !== "text" || this.roles.get(messageID)?.role === "user") break;
        this.emit({ session_id: sessionID!, type: "delta", text: delta });
        break;
      }
      case "session.status": {
        const status = props.status as { type: string; attempt?: number; message?: string; next?: number };
        if (!turn) break;
        if (status.type !== "idle") turn.sawBusy = true;
        if (status.type === "retry") turn.onRetry?.(status.attempt ?? 1, status.message ?? "the request failed", status.next);
        break;
      }
      case "session.idle": {
        if (!sessionID) break;
        if (turn) {
          // An idle seen before this attempt went busy belongs to the previous attempt.
          if (turn.sawBusy) {
            turn.idle = true;
            for (const waiter of turn.waiters.splice(0)) waiter();
          }
        } else if (forward && !this.managed.has(sessionID)) {
          // A reply still running from before this process started.
          this.emit({ session_id: sessionID, type: "done" });
        }
        this.forget(sessionID);
        break;
      }
      case "session.error": {
        const error = props.error as { name?: string; data?: { message?: string } } | undefined;
        const message = (error?.data?.message ?? error?.name ?? "Unknown error").split("\n")[0]!;
        if (turn) turn.errors.push(message);
        else if (forward && !this.managed.has(sessionID!)) {
          this.emit({ session_id: sessionID!, type: "error", text: message });
        }
        break;
      }
      case "permission.asked": {
        // Nobody can answer a prompt here, and waiting would hang the session.
        void this.api
          .rejectPermission(props.id)
          .catch((error) => this.options.logger.warn(`Could not reject a permission request: ${errorMessage(error)}`));
        if (forward) {
          this.emit({ session_id: sessionID!, type: "tool", text: `permission denied: ${props.permission}` });
        }
        break;
      }
      case "question.asked": {
        void this.api
          .rejectQuestion(props.id)
          .catch((error) => this.options.logger.warn(`Could not dismiss a question: ${errorMessage(error)}`));
        break;
      }
    }
  }

  /** OpenCode's completed tool part carries the session ID and the MCP text output. */
  noteToolResult(sessionID: string, part: { type: string; tool?: string; state?: { status: string; output?: string } }): void {
    if (!this.options.onActivity || part.type !== "tool" || part.state?.status !== "completed" ||
      !part.tool || !/^home_(?:todo_add|todo_update|todo_complete|todo_delete|memory_write|memory_append|capture_mark|library_add|library_update|heartbeat_finding)$/.test(part.tool) ||
      typeof part.state.output !== "string") return;
    let value: unknown;
    try {
      value = JSON.parse(part.state.output);
    } catch {
      return;
    }
    for (const entry of Array.isArray(value) ? value : [value]) {
      const id: unknown = entry?.activity_id;
      if (typeof id !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/.test(id)) continue;
      try {
        const activity = this.options.onActivity(sessionID, id, this.turns.get(sessionID)?.agent);
        if (activity && this.options.isChatSession(sessionID)) this.emit({ session_id: sessionID, type: "change", activity });
      } catch (error) {
        this.options.logger.error("Could not associate MCP activity with its OpenCode session", error);
      }
    }
  }

  private forget(sessionID: string): void {
    for (const map of [this.partTypes, this.roles]) {
      for (const [key, value] of map) if (value.sessionID === sessionID) map.delete(key);
    }
    for (const [key, value] of this.announcedTools) if (value === sessionID) this.announcedTools.delete(key);
  }
}
