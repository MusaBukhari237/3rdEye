"use client";

import type { ChatMessage, ChatSession } from "@thirdeye/contract";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import useSWR from "swr";
import { BackIcon, SendIcon, TrashIcon } from "@/components/icons";
import { Markdown } from "@/components/Markdown";
import { useToast } from "@/components/Toast";
import { Empty, Loading, LoadError, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { type StreamState, toolLabel, visibleMessages } from "@/lib/chat";
import { tempId } from "@/lib/id";
import { AGENT_NAMES, messagesKey } from "./shared";

function Tools({ labels }: { labels: string[] }) {
  if (!labels.length) return null;
  return (
    <ul aria-label="Tools used" className="mb-1.5 flex flex-wrap gap-1">
      {labels.map((label, i) => (
        <li key={i} className="chip">
          <span className="truncate">{label}</span>
        </li>
      ))}
    </ul>
  );
}

function Bubble({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="ml-auto w-fit max-w-[85%] rounded-3xl rounded-br-lg bg-ink px-4 py-2.5 text-ink-fg break-words whitespace-pre-wrap">
        {message.text}
      </div>
    );
  }
  const tools = (message.parts ?? []).map(toolLabel).filter((label): label is string => label !== null);
  return (
    <div className="min-w-0">
      <Tools labels={tools} />
      {message.text && <Markdown>{message.text}</Markdown>}
    </div>
  );
}

export function Conversation({
  id,
  session,
  stream,
  connected,
  onBegin,
  onFailed,
  onSent,
  onBack,
  onDelete,
}: {
  id: string;
  session: ChatSession | undefined;
  stream: StreamState | undefined;
  connected: boolean;
  onBegin: () => void;
  onFailed: () => void;
  onSent: () => void;
  onBack: () => void;
  onDelete: () => Promise<void>;
}) {
  const pending = !!stream?.pending;
  const { data, error, mutate } = useSWR<ChatMessage[]>(messagesKey(id), { revalidateOnFocus: !pending });
  const toast = useToast();
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);

  const { messages, live } = visibleMessages(data ?? [], stream);

  // Follow new text unless the reader has scrolled up.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [data, live?.text, live?.tools.length, live?.error]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight + 2, 160)}px`;
  }, [input]);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const text = input.trim();
    if (!text || pending || sending) return;
    const temp: ChatMessage = { id: tempId(), role: "user", text, parts: [] };
    setInput("");
    setSending(true);
    stick.current = true;
    onBegin();
    await mutate((list) => [...(list ?? []), temp], { revalidate: false });
    try {
      await api(`/chat/sessions/${encodeURIComponent(id)}/messages`, { method: "POST", body: { text } });
      onSent();
    } catch (cause) {
      onFailed();
      await mutate((list) => list?.filter((m) => m.id !== temp.id), { revalidate: true });
      setInput((current) => current || text);
      toast({ message: `Not sent. ${errorMessage(cause)}`, tone: "error" });
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-1 border-b border-line px-2">
        <button type="button" className="grid size-11 place-items-center md:hidden" aria-label="Back to chats" onClick={onBack}>
          <BackIcon />
        </button>
        {confirmDelete ? (
          <div className="flex min-h-14 min-w-0 flex-1 items-center gap-2 pl-2">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">Delete this chat?</span>
            <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
              Keep
            </button>
            <button type="button" className="btn btn-danger-solid" onClick={() => void onDelete()}>
              Delete
            </button>
          </div>
        ) : (
          <div className="flex min-h-14 min-w-0 flex-1 items-center gap-2 md:pl-3">
            <h2 className="min-w-0 truncate font-semibold">{session?.title ?? "Chat"}</h2>
            {session && <span className="chip shrink-0">{AGENT_NAMES[session.agent] ?? session.agent}</span>}
            <button
              type="button"
              className="ml-auto grid size-11 shrink-0 place-items-center text-muted"
              aria-label="Delete chat"
              onClick={() => setConfirmDelete(true)}
            >
              <TrashIcon width={20} height={20} />
            </button>
          </div>
        )}
      </header>

      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(event) => {
          const element = event.currentTarget;
          stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        }}
      >
        <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
          {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
          {!data && !error && <Loading />}
          {data && messages.length === 0 && !live && <Empty>Say something.</Empty>}
          {messages.map((message) => (
            <Bubble key={message.id} message={message} />
          ))}
          {live && (
            <div className="min-w-0" aria-busy={live.pending}>
              <Tools labels={live.tools} />
              {live.text && <Markdown>{live.text}</Markdown>}
              {live.pending && !live.text && (
                <p role="status" className="flex items-center gap-2 text-sm text-muted">
                  <Spinner /> Thinking…
                </p>
              )}
              {live.error && (
                <p role="alert" className="rounded-xl bg-danger-soft px-3 py-2 text-sm break-words text-danger">
                  {live.error}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="shrink-0 p-2 md:p-4">
        {!connected && (
          <p role="status" className="pb-2 text-center text-xs text-warn">
            Reconnecting…
          </p>
        )}
        <form onSubmit={send} className="float mx-auto flex w-full max-w-3xl items-end gap-2 rounded-[1.75rem] p-1.5">
          <textarea
            ref={box}
            className="max-h-40 min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3.5 py-2.5 leading-6 outline-none"
            rows={1}
            placeholder="Message"
            aria-label="Message"
            enterKeyHint="send"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) void send(event);
            }}
          />
          <button type="submit" className="btn btn-primary size-11 shrink-0 px-0" aria-label="Send" disabled={!input.trim() || pending || sending}>
            {pending ? <Spinner /> : <SendIcon />}
          </button>
        </form>
      </div>
    </div>
  );
}
