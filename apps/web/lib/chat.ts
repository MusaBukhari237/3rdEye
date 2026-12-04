// Chat streaming logic (pure parts).
import type { Activity, ChatEvent, ChatMessage } from "@thirdeye/contract";

/** The reply being received for one session. */
export interface StreamState {
  text: string;
  tools: string[];
  /** What the agent changed, each with its own undo. */
  changes: Activity[];
  pending: boolean;
  done: boolean;
  error?: string;
}

export const emptyStream = (): StreamState => ({ text: "", tools: [], changes: [], pending: true, done: false });

export function reduceStream(state: StreamState | undefined, event: ChatEvent): StreamState {
  // Anything after a finished reply starts a new one.
  const base = state && !state.done ? state : emptyStream();
  switch (event.type) {
    case "delta":
      return { ...base, text: base.text + (event.text ?? "") };
    case "tool":
      return { ...base, tools: [...base.tools, event.text || "tool"] };
    case "change":
      return event.activity ? { ...base, changes: [...base.changes, event.activity] } : base;
    case "done":
      // "done" after an error must not hide the error.
      if (state?.error) return state;
      return { ...(state ?? base), pending: false, done: true };
    case "error":
      return { ...base, pending: false, done: true, error: event.text || "Something went wrong" };
  }
}

const TYPES = ["delta", "done", "error", "tool", "change"] as const;

/** Reads one server-sent event. Falls back to the SSE event name when the data has no type. */
export function parseChatEvent(data: string, eventName = "message"): ChatEvent | null {
  try {
    const value = JSON.parse(data) as Partial<ChatEvent> | null;
    if (!value || typeof value.session_id !== "string") return null;
    const type = TYPES.find((t) => t === (value.type ?? eventName));
    if (!type) return null;
    const activity = value.activity && typeof value.activity.id === "string" ? value.activity : undefined;
    return { session_id: value.session_id, type, text: typeof value.text === "string" ? value.text : undefined, ...(activity && { activity }) };
  } catch {
    return null;
  }
}

/** Label for a tool entry in a saved message, or null for other kinds of parts. */
export function toolLabel(part: unknown): string | null {
  if (!part || typeof part !== "object") return null;
  const value = part as Record<string, unknown>;
  if (value.type !== "tool") return null;
  const label = [value.text, value.tool, value.name].find((v) => typeof v === "string" && v);
  return (label as string | undefined) ?? "tool";
}

/**
 * Messages to draw next to the live reply. Some servers list the unfinished reply among the
 * saved messages; it is left out so it does not show twice.
 */
export function visibleMessages(messages: ChatMessage[], stream: StreamState | undefined) {
  const last = messages.at(-1);
  const savedReply = last?.role === "assistant" ? last : undefined;
  // Finished and already saved: the saved message replaces the live one.
  if (!stream || (stream.done && !stream.error && savedReply)) return { messages, live: undefined };
  const duplicate =
    !!savedReply && !!stream.text && (stream.text.startsWith(savedReply.text) || savedReply.text.startsWith(stream.text));
  return { messages: duplicate ? messages.slice(0, -1) : messages, live: stream };
}
