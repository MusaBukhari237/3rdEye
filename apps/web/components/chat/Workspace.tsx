"use client";

import type { AgentsState } from "@thirdeye/contract/agents";
import type { ChatContext, ChatMessage, ChatSend, ChatSession, FileRef } from "@thirdeye/contract/chat";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { Eye } from "@/components/Eye";
import { CloseIcon } from "@/components/icons";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { chatPath, messageInput } from "@/lib/chat";
import { MessageBox } from "./MessageBox";
import { Transcript } from "./Transcript";
import { type ChatOptions, DEFAULT_CHAT_OPTIONS, useChatSession, usePendingTurns } from "./useChat";

const noMessages: ChatMessage[] = [];

interface Draft { text: string; files: FileRef[] }
const emptyDraft: Draft = { text: "", files: [] };

interface Props {
  id: string | null;
  origin: "chat" | "page";
  onSelect: (id: string | null) => void;
  placeholder: string;
  greeting?: ReactNode;
  starters?: (fill: (text: string) => void) => ReactNode;
  context?: () => ChatContext;
  jump?: string | null;
  fill?: { text: string; files?: FileRef[]; send?: boolean } | null;
  compact?: boolean;
}

export function Workspace({ id, origin, onSelect, placeholder, greeting, starters, context, jump, fill, compact }: Props) {
  const detail = useChatSession(id);
  const agents = useSWR<AgentsState>("/agents");
  const toast = useToast();
  const session = detail.data?.session;
  const messages = detail.data?.messages ?? noMessages;
  const turns = usePendingTurns(id, detail.data?.messages);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [choices, setChoices] = useState<Record<string, ChatOptions>>({});
  const [focus, setFocus] = useState(0);
  const [modelSignal, setModelSignal] = useState(0);
  const [creating, setCreating] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const submitting = useRef(false);
  const saved = useRef<Promise<unknown>>(Promise.resolve());
  const selection = useRef(id);
  selection.current = id;
  const draftKey = id ?? "new";
  const draft = drafts[draftKey] ?? emptyDraft;
  const options = choices[draftKey] ?? (session ? { model: session.model, effort: session.effort, access: session.access } : DEFAULT_CHAT_OPTIONS);
  const running = !!session?.running || turns.pending.some((turn) => !turn.error);
  const history = useMemo(() => messages.filter((message) => message.role === "user")
    .map((message) => messageInput(message).text).filter(Boolean), [messages]);

  function setDraft(next: Draft | ((previous: Draft) => Draft), key = draftKey) {
    setDrafts((all) => ({ ...all, [key]: typeof next === "function" ? next(all[key] ?? emptyDraft) : next }));
  }

  function prefill(text: string, files: FileRef[] = []) {
    setDraft({ text, files });
    setFocus((count) => count + 1);
  }

  function setOptions(next: ChatOptions) {
    setChoices((all) => ({ ...all, [draftKey]: next }));
    if (!id) return;
    saved.current = saved.current.catch(() => {}).then(() => detail.patch(id, next)).catch((error: unknown) => {
      toast({ message: "Couldn’t save chat settings. " + errorMessage(error), tone: "error" });
    });
  }

  async function send(input: ChatSend, clear = false, retryKey?: string) {
    if (submitting.current) return false;
    submitting.current = true;
    if (!id) setCreating(true);
    const startingId = id;
    let sessionId = id;
    try {
      if (!sessionId) {
        const created = await api<ChatSession>("/chat/sessions", { method: "POST", body: { origin, ...options } });
        sessionId = created.id;
        detail.seed(created);
        if (selection.current === startingId) {
          setChoices((all) => ({ ...all, [sessionId!]: options }));
          onSelect(sessionId);
        }
      }
      const payload: ChatSend = { ...input, ...options, context: input.context ?? context?.() };
      if (clear) {
        setDraft((current) => current.text.trim() === input.text ? emptyDraft : current);
      }
      await saved.current;
      await turns.send(sessionId, payload, retryKey);
      return true;
    } catch (error) {
      toast({ message: "Couldn’t start the chat. " + errorMessage(error), tone: "error" });
      return false;
    } finally {
      setCreating(false);
      submitting.current = false;
    }
  }

  async function stop() {
    if (!id || stopping) return;
    setStopping(true);
    try {
      await api(chatPath(id) + "/stop", { method: "POST" });
      turns.clearQueued(id);
    } catch (error) {
      toast({ message: "Couldn’t stop the reply. " + errorMessage(error), tone: "error" });
    } finally {
      setStopping(false);
    }
  }

  function newChat() {
    if (creating) return;
    onSelect(null);
    setDraft(emptyDraft, "new");
    setFocus((count) => count + 1);
  }

  function fromMessage(message: ChatMessage) {
    const index = messages.indexOf(message);
    return message.role === "user" ? message : messages.slice(0, index).findLast((part) => part.role === "user");
  }

  function edit(message: ChatMessage) {
    const original = fromMessage(message);
    if (!original) return;
    prefill(messageInput(original).text, original.parts.flatMap((part) => part.type === "file" ? [part.file] : []));
  }

  function retry(message: ChatMessage) {
    const original = fromMessage(message);
    if (original) void send(messageInput(original));
  }

  async function permission(part: string, option: string) {
    if (!id) return false;
    try {
      await api(chatPath(id) + "/permission", { method: "POST", body: { part_id: part, option_id: option } });
      return true;
    } catch (error) {
      toast({ message: "Couldn’t answer the request. " + errorMessage(error), tone: "error" });
      return false;
    }
  }

  const latest = useRef({ edit, retry, permission, stop, newChat, running });
  latest.current = { edit, retry, permission, stop, newChat, running };
  // Finished messages keep their props while a different message streams.
  const onEdit = useCallback((message: ChatMessage) => latest.current.edit(message), []);
  const onRetry = useCallback((message: ChatMessage) => latest.current.retry(message), []);
  const onAnotherModel = useCallback((message: ChatMessage) => {
    latest.current.edit(message);
    setModelSignal((count) => count + 1);
  }, []);
  const onPermission = useCallback((part: string, option: string) => latest.current.permission(part, option), []);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        latest.current.newChat();
      } else if (event.key === "Escape" && latest.current.running) {
        event.preventDefault();
        void latest.current.stop();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  const marked = useRef(new Set<string>());
  useEffect(() => {
    // Read again after every answer that comes while it is open.
    if (session && !session.unread) marked.current.delete(session.id);
    if (!session?.unread || marked.current.has(session.id)) return;
    marked.current.add(session.id);
    void detail.patch(session.id, { unread: false }).catch(() => marked.current.delete(session.id));
  }, [session, detail.patch]);

  const appliedFill = useRef<Props["fill"]>(null);
  useEffect(() => {
    if (!fill || fill === appliedFill.current) return;
    appliedFill.current = fill;
    if (fill.send) void send({ text: fill.text, files: fill.files?.map((file) => file.id) });
    else prefill(fill.text, fill.files);
  }, [fill]);

  const pending = turns.pending.map((turn) => (
    <article className="chat-message" data-role="user" key={turn.key}>
      <div className="chat-message-body">
        {turn.input.text && <p className="chat-user-text">{turn.input.text}</p>}
        {!!turn.input.files?.length && <p className="chat-queued">{turn.input.files.length} {turn.input.files.length === 1 ? "attachment" : "attachments"}</p>}
        {turn.error ? (
          <div className="tile chat-turn-error" role="alert">
            <p>Couldn’t send. {turn.error}</p>
            <div className="chat-card-actions">
              <button type="button" className="btn" onClick={() => void send(turn.input, false, turn.key)}>Try again</button>
              <button type="button" className="btn btn-quiet" onClick={() => { prefill(turn.input.text); turns.dismiss(turn.key); }}>Edit message</button>
            </div>
          </div>
        ) : <p className="chat-queued">{turn.sending ? "Sending…" : session?.running ? "Queued" : "Sent"}</p>}
      </div>
    </article>
  ));

  const empty = !id;
  return (
    <section className="chat-workspace" data-empty={empty} data-compact={!!compact} aria-label={compact ? "Page conversation" : "Chat conversation"}>
      {empty && greeting && <div className="chat-greeting">{greeting}</div>}
      {!empty && (detail.error ? (
        <div className="chat-workspace-problem" role="alert">
          <p>Couldn’t open this chat. {errorMessage(detail.error)}</p>
          <button type="button" className="btn" onClick={() => void detail.mutate()}>Try again</button>
          <button type="button" className="btn btn-quiet" onClick={newChat}>New chat</button>
        </div>
      ) : !detail.data ? (
        <div className="chat-workspace-problem" role="status"><Spinner /> Loading the conversation…</div>
      ) : (
        <Transcript key={id} messages={messages} running={!!session?.running} waiting={!!session?.waiting} jump={jump}
          onEdit={onEdit} onRetry={onRetry} onAnotherModel={onAnotherModel} onPermission={onPermission}>
          {pending}
        </Transcript>
      ))}
      <div className="chat-composition">
        {!!draft.files.length && (
          <ul className="chat-retained" aria-label="Attachments to resend">
            {draft.files.map((file) => (
              <li key={file.id} className="tile"><span>{file.name}</span>
                <button type="button" className="icon-btn" aria-label={"Remove " + file.name}
                  onClick={() => setDraft({ ...draft, files: draft.files.filter((item) => item.id !== file.id) })}><CloseIcon width={16} height={16} /></button>
              </li>
            ))}
          </ul>
        )}
        {(!id || !!detail.data) && <MessageBox key={draftKey} draft={draft.text} onDraft={(text) => setDraft((current) => ({ ...current, text }))}
          retainedCount={draft.files.length} onSend={(text, files) => send({ text, files: [...draft.files, ...files].map((file) => file.id) }, true)}
          options={options} onOptions={setOptions} agents={agents.data} placeholder={placeholder} compact={compact}
          running={running && !stopping} sending={creating || turns.pending.some((turn) => turn.sending)} history={history}
          focusSignal={focus} pickModelSignal={modelSignal} onStop={() => void stop()} onNew={newChat} onKeys={() => setShortcuts(true)} />}
        {empty && starters?.(prefill)}
      </div>
      {shortcuts && <ShortcutSheet onClose={() => setShortcuts(false)} />}
    </section>
  );
}

export function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet label="Keyboard shortcuts" width="29rem" onClose={onClose}>
      <dl className="chat-shortcuts">
        {[
          ["New chat", "Ctrl+Shift+O"], ["Stop reply", "Esc"], ["Send or queue", "Enter"], ["New line", "Shift+Enter"],
          ["Previous message at the start of the draft", "↑"], ["Show commands", "/"], ["Mention an item", "@"],
          ["Pick a favourite in the model picker", "Ctrl+1–9"],
        ].map(([action, key]) => <div key={key}><dt>{action}</dt><dd><kbd>{key}</kbd></dd></div>)}
      </dl>
    </Sheet>
  );
}

export function ChatMark() {
  return <Eye className="chat-eye" pulse />;
}
