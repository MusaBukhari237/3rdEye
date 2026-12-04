"use client";

import type { AgentName, ChatSession } from "@thirdeye/contract";
import { type CSSProperties, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { BackIcon, PlusIcon } from "@/components/icons";
import { useToast } from "@/components/Toast";
import { CoverArtwork } from "@/components/todos/TodoPic";
import { Empty, Loading, LoadError, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { artCover } from "@/lib/cover";
import { KEYS, useNow, useSettings, useUrlSelection } from "@/lib/hooks";
import { formatWhen } from "@/lib/time";
import { Conversation } from "./Conversation";
import { AGENT_NAMES, AGENTS, messagesKey } from "./shared";
import { useChatStream } from "./useChatStream";

function Picker({ onPick, busy, onBack }: { onPick: (agent: AgentName) => void; busy: AgentName | null; onBack?: () => void }) {
  return (
    <div className="m-auto w-full max-w-3xl p-5">
      <h2 className="mb-5 text-center text-3xl font-medium">Who do you need?</h2>
      <div className="grid gap-3 @lg:grid-cols-3">
        {AGENTS.map((agent) => (
          <button
            key={agent.id}
            type="button"
            disabled={busy !== null}
            onClick={() => onPick(agent.id)}
            className="pic pic-lift flex min-h-36 w-full flex-col justify-end rounded-[1.75rem] p-5 text-left disabled:opacity-60 @lg:min-h-64"
            style={{ "--a": artCover(agent.art).tint } as CSSProperties}
          >
            <CoverArtwork cover={artCover(agent.art)} />
            <span>
              <span className="block text-2xl font-medium">{agent.name}</span>
              <span className="block text-sm text-white/90">{agent.hint}</span>
            </span>
            {busy === agent.id && <Spinner className="size-5" />}
          </button>
        ))}
      </div>
      {onBack && (
        <button type="button" className="btn btn-quiet mt-3 w-full md:hidden" onClick={onBack}>
          <BackIcon width={18} height={18} /> Back
        </button>
      )}
    </div>
  );
}

export function ChatView() {
  const sessions = useSWR<ChatSession[]>(KEYS.sessions);
  const { mutate } = useSWRConfig();
  const { selected, open, close } = useUrlSelection("s");
  const { timezone } = useSettings();
  const toast = useToast();
  const now = useNow();
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState<AgentName | null>(null);

  const stream = useChatStream({
    onSettled: async (id) => {
      try {
        await mutate(messagesKey(id));
        stream.settle(id);
      } catch {
        // Keep the streamed text on screen if reloading fails.
      }
      void sessions.mutate();
    },
    onReconnect: () => void mutate((key) => typeof key === "string" && key.startsWith("/chat/")),
  });

  async function create(agent: AgentName) {
    setCreating(agent);
    try {
      const { id } = await api<{ id: string }>("/chat/sessions", { method: "POST", body: { agent } });
      await sessions.mutate(
        (list) => [
          { id, agent, title: "New chat", updated: new Date().toISOString() },
          ...(list ?? []).filter((s) => s.id !== id),
        ],
        { revalidate: true },
      );
      open(id);
      setPicking(false);
    } catch (error) {
      toast({ message: `Couldn't start a chat. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setCreating(null);
    }
  }

  async function remove(id: string) {
    try {
      await api(`/chat/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
      stream.cancel(id);
      await sessions.mutate((list) => list?.filter((s) => s.id !== id), { revalidate: true });
      close();
    } catch (error) {
      toast({ message: `Not deleted. ${errorMessage(error)}`, tone: "error" });
    }
  }

  const list = sessions.data;
  const empty = list?.length === 0;
  // On a phone only one of the two panes is on screen.
  const showRight = !!selected || picking || empty;

  return (
    <div className="mx-auto flex h-full max-w-[160rem] gap-4 px-3 pt-[max(4.5rem,env(safe-area-inset-top))] pb-[calc(5.75rem+env(safe-area-inset-bottom))] md:px-5 md:pt-27 md:pb-5">
      <div className={`${showRight ? "hidden md:flex" : "flex"} card w-full min-w-0 flex-col md:w-80 md:shrink-0`}>
        <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-4">
          <h1 className="text-2xl font-medium tracking-tight">Chat</h1>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              if (selected) close();
              setPicking(true);
            }}
          >
            <PlusIcon width={18} height={18} /> New chat
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {sessions.error && <LoadError message={errorMessage(sessions.error)} onRetry={() => void sessions.mutate()} />}
          {!list && !sessions.error && <Loading />}
          {empty && <Empty>No chats yet.</Empty>}
          <ul className="space-y-1">
            {list?.map((session) => (
              <li key={session.id}>
                <button
                  type="button"
                  aria-current={selected === session.id ? "true" : undefined}
                  onClick={() => {
                    setPicking(false);
                    open(session.id);
                  }}
                  className={`min-h-16 w-full rounded-2xl px-3 py-2 text-left ${
                    selected === session.id
                      ? "bg-accent-soft"
                      : "hover:bg-surface-2"
                  }`}
                >
                  <span className="block truncate font-medium">{session.title || "Chat"}</span>
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                    <span className="chip">{AGENT_NAMES[session.agent] ?? session.agent}</span>
                    {stream.streams[session.id]?.pending ? <Spinner className="size-3" /> : formatWhen(session.updated, timezone, now)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className={`${showRight ? "flex" : "hidden md:flex"} card min-w-0 flex-1 flex-col overflow-hidden`}>
        {selected ? (
          <Conversation
            key={selected}
            id={selected}
            session={list?.find((s) => s.id === selected)}
            stream={stream.streams[selected]}
            connected={stream.connected}
            onBegin={() => stream.begin(selected)}
            onFailed={() => stream.cancel(selected)}
            onSent={() => void sessions.mutate()}
            onBack={close}
            onDelete={() => remove(selected)}
          />
        ) : (
          <div className="@container flex min-h-0 flex-1 overflow-y-auto">
            <Picker onPick={create} busy={creating} onBack={picking && !empty ? () => setPicking(false) : undefined} />
          </div>
        )}
      </div>
    </div>
  );
}
