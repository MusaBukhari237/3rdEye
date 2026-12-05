"use client";

import type { Today } from "@thirdeye/contract";
import type { HeartbeatRun, Thumb as ThumbData } from "@thirdeye/contract/live";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import useSWR from "swr";
import { ChatMark, ShortcutSheet, Workspace } from "@/components/chat/Workspace";
import { Threads } from "@/components/chat/Threads";
import { useChatList } from "@/components/chat/useChat";
import { KeysIcon, ListIcon } from "@/components/icons";
import { Sheet } from "@/components/Sheet";
import { Thumb } from "@/components/Thumb";
import { Page } from "@/components/ui";
import { chatHref } from "@/lib/chat";
import { KEYS, useSettings } from "@/lib/hooks";

const MOBILE = "(max-width: 799px)";
function watchMobile(listener: () => void) {
  const query = window.matchMedia(MOBILE);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function Starter({ thumb, title, detail, onClick }: { thumb: ThumbData; title: string; detail: string; onClick: () => void }) {
  return (
    <button type="button" className="chat-starter" onClick={onClick}>
      <span className="relative isolate size-11 shrink-0 overflow-hidden rounded-[0.875rem]">
        <Thumb thumb={thumb} />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-sm text-muted">{detail}</span>
      </span>
    </button>
  );
}

export function ChatView() {
  const params = useSearchParams();
  const id = params.get("s");
  const jump = params.get("m");
  const { active, archived } = useChatList();
  const settings = useSettings();
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const mobile = useSyncExternalStore(watchMobile, () => window.matchMedia(MOBILE).matches, () => false);
  const today = useSWR<Today>(id ? null : KEYS.today);
  const heartbeat = useSWR<HeartbeatRun[]>(id ? null : "/heartbeat/runs");
  const owner = settings.data?.["owner.name"]?.trim();
  const selected = [...(active.data?.sessions ?? []), ...(archived.data?.sessions ?? [])].find((session) => session.id === id);
  const unfinished = active.data?.sessions.find((session) => session.running || session.waiting || session.unread);
  const due = (today.data?.today.length ?? 0) + (today.data?.overdue.length ?? 0);
  const lastCheck = heartbeat.data?.find((run) => run.status === "done" && run.summary);
  const pinnedCollapsed = collapsed || mobile;

  useEffect(() => {
    try { setCollapsed(localStorage.getItem("thirdeye.chat.collapsed") === "yes"); } catch {}
  }, []);

  function toggleSidebar() {
    if (mobile) {
      setDrawer(true);
      return;
    }
    const next = !collapsed;
    setCollapsed(next);
    try { localStorage.setItem("thirdeye.chat.collapsed", next ? "yes" : "no"); } catch {}
  }

  function navigate(next: string | null, message?: string) {
    const path = next ? chatHref(next, message) : "/chat";
    if (path !== window.location.pathname + window.location.search) window.history.pushState(null, "", path);
    setDrawer(false);
  }

  const threads = (
    <Threads list={active.data} archived={archived.data} problem={active.error} archiveProblem={archived.error}
      onReload={() => void active.mutate()} onReloadArchive={() => void archived.mutate()}
      selected={id} onSelect={navigate} onNew={() => navigate(null)} timezone={settings.timezone} />
  );

  return (
    <Page title="Chat" fill="full">
      <div className="chat-layout" data-collapsed={pinnedCollapsed}>
        {!pinnedCollapsed && <aside className="card chat-sidebar" aria-label="Chats">{threads}</aside>}
        <div className="card chat-main">
          <header className="chat-toolbar">
            <button type="button" className="icon-btn" aria-label={pinnedCollapsed ? "Show chats" : "Hide chats"} title={pinnedCollapsed ? "Show chats" : "Hide chats"}
              aria-expanded={!pinnedCollapsed || drawer} onClick={toggleSidebar}><ListIcon width={20} height={20} /></button>
            {id && <span className="chat-current-title">{selected?.title || "Conversation"}</span>}
            <button type="button" className="icon-btn chat-key-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts" onClick={() => setShortcuts(true)}><KeysIcon width={20} height={20} /></button>
          </header>
          <Workspace id={id} origin="chat" onSelect={navigate} jump={jump} placeholder={id ? "Ask a follow-up…" : "Ask anything…"}
            greeting={<><ChatMark /><h2>{owner ? "What’s up, " + owner.split(" ")[0] + "?" : "What’s up?"}</h2></>}
            starters={(fill) => (
              <div className="chat-starters" aria-label="Suggestions">
                {due > 0 && <Starter thumb={{ kind: "art", name: "routine" }} title="Plan my day" detail={`${due} due or late`} onClick={() => fill("Plan my day from what is due or late. What first, and why?")} />}
                {lastCheck && <Starter thumb={{ kind: "art", name: "idea" }} title="What did you find?" detail={lastCheck.summary} onClick={() => fill("What did your last look around find that needs me?")} />}
                {unfinished && <Starter thumb={{ kind: "art", name: "chat" }} title={unfinished.waiting ? "Answer a question" : "Go on where we stopped"} detail={unfinished.title || "Chat"} onClick={() => navigate(unfinished.id)} />}
                <Starter thumb={{ kind: "art", name: "launch" }} title="Make me a tool" detail="A page or helper of your own" onClick={() => fill("Make me a tool for 3rdEye that ")} />
              </div>
            )} />
        </div>
      </div>
      {mobile && drawer && <Sheet label="Chats" onClose={() => setDrawer(false)}><div className="chat-mobile-threads">{threads}</div></Sheet>}
      {shortcuts && <ShortcutSheet onClose={() => setShortcuts(false)} />}
    </Page>
  );
}
