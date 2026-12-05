"use client";

import type { ChatContext, ChatEvent, ChatMessage, ChatPart, ChatSend, ChatSession, FileRef } from "@thirdeye/contract/chat";
import type { Model } from "@thirdeye/contract/agents";
import { useEffect } from "react";

export const chatPath = (id: string) => "/chat/sessions/" + encodeURIComponent(id);
export const chatHref = (id: string, messageId?: string) =>
  "/chat?s=" + encodeURIComponent(id) + (messageId ? "&m=" + encodeURIComponent(messageId) : "");

export interface ChatDetail {
  session: ChatSession;
  messages: ChatMessage[];
}

export function updateChat(detail: ChatDetail, event: ChatEvent): ChatDetail {
  if (event.type === "session") {
    return event.session.id === detail.session.id ? { ...detail, session: event.session } : detail;
  }
  if (event.session_id !== detail.session.id || event.type === "gone") return detail;
  const id = event.type === "message" ? event.message.id : event.message_id;
  const index = detail.messages.findIndex((message) => message.id === id);
  const previous = detail.messages[index];
  let message: ChatMessage = previous ?? {
    id, role: "assistant", at: "", model: detail.session.model, parts: [], error: "",
  };

  switch (event.type) {
    case "message":
      message = event.message;
      break;
    case "part": {
      const at = message.parts.findIndex((part) => part.id === event.part.id);
      const parts = replaceAt(message.parts, at, event.part);
      message = { ...message, parts };
      break;
    }
    case "delta": {
      const at = message.parts.findIndex((part) => part.id === event.part_id);
      const part = message.parts[at];
      const next: ChatPart = part
        ? part.type === "text" || part.type === "thinking"
          ? { ...part, text: part.text + event.text }
          : part
        : { type: "text", id: event.part_id, text: event.text };
      message = { ...message, parts: replaceAt(message.parts, at, next) };
      break;
    }
    case "done":
      message = { ...message, error: event.error || message.error };
      break;
  }

  return { ...detail, messages: replaceAt(detail.messages, index, message) };
}

function replaceAt<T>(list: T[], at: number, value: T): T[] {
  if (at < 0) return [...list, value];
  const next = list.slice();
  next[at] = value;
  return next;
}

export function messageInput(message: ChatMessage): ChatSend {
  return {
    text: message.parts.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n\n"),
    files: message.parts.flatMap((part) => part.type === "file" ? [part.file.id] : []),
  };
}

export function fileAddress(file: FileRef): string {
  return "/api/proxy/files/" + encodeURIComponent(file.id);
}

const views = new Map<string, { owner: symbol; context: ChatContext }>();

/** Pages publish the actual order of the items on screen. The composer reads it at send time. */
export type Visible = NonNullable<ChatContext["visible"]>;

export function useVisible(page: string, label: string, items: Visible) {
  useEffect(() => {
    const owner = Symbol(page);
    views.set(page, { owner, context: { page, label, visible: items.slice(0, 40) } });
    return () => {
      if (views.get(page)?.owner === owner) views.delete(page);
    };
  }, [page, label, items]);
}

export function pageContext(page: string, label: string, params: URLSearchParams): ChatContext {
  const context: ChatContext = { ...(views.get(page)?.context ?? { page, label }) };
  const todo = params.get("id");
  const note = params.get("note");
  if (page === "todos" && todo) context.todo_id = todo;
  if (page === "memory" && note) context.note_path = note;
  if (page.startsWith("tool:")) context.tool_id = page.slice(5);
  return context;
}

export const ACCESS_CHOICES = [
  { id: "ask", title: "Ask first", detail: "Ask before working outside 3rdEye, deleting, sending, or adding tools. Other changes in 3rdEye can be undone." },
  { id: "edits", title: "Edit files, ask for the rest", detail: "Read and edit files. Ask before running commands or taking other protected actions." },
  { id: "full", title: "Full access", detail: "Work with your access on this machine without asking. This can include running commands, deleting files, or sending messages." },
] as const;

export function pickModels(models: Model[], query: string, account: string): Model[] {
  const term = query.trim().toLowerCase();
  return models.filter((model) => {
    if (account === "*" && !model.starred) return false;
    if (account && account !== "*" && model.connection_id !== account) return false;
    return (model.name + " " + model.id + " " + model.blurb).toLowerCase().includes(term);
  });
}

export function composerToken(text: string, at: number) {
  const match = /(?:^|\s)([/@])([^\s]*)$/.exec(text.slice(0, at));
  if (!match || (match[1] === "/" && match.index !== 0)) return null;
  const value = match[2] ?? "";
  return { kind: match[1] === "@" ? "mention" as const : "command" as const, value, start: at - value.length - 1 };
}

export function workSummary(parts: Extract<ChatPart, { type: "tool" | "change" }>[]) {
  const tools = parts.filter((part) => part.type === "tool");
  const changes = parts.filter((part) => part.type === "change");
  const reads = tools.filter((part) => part.kind === "read" || part.kind === "search" || part.kind === "fetch").length;
  const other = tools.length - reads;
  const counts = new Map<string, number>();
  for (const { activity } of changes) {
    const name = { todo: "to-do", memory: "note", capture: "capture", library: "library item", finding: "finding", app: "app" }[activity.kind] ?? "item";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const bits = [
    ...(reads ? ["Read " + reads + (reads === 1 ? " source" : " sources")] : []),
    ...[...counts].map(([name, count]) => "changed " + count + " " + name + (count === 1 ? "" : "s")),
    ...(other ? [reads || counts.size ? `${other} more` : `${other} ${other === 1 ? "step" : "steps"}`] : []),
  ];
  const line = bits.join(", ");
  return (line.charAt(0).toUpperCase() + line.slice(1)) || "Work";
}
