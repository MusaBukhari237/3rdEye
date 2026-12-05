"use client";

import type { ChatGroup, ChatSearchHit, ChatSession } from "@thirdeye/contract/chat";
import { type ReactNode, useEffect, useState } from "react";
import useSWR from "swr";
import { ChevronIcon, DotsIcon, FolderIcon, PlusIcon, SearchIcon } from "@/components/icons";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { chatPath } from "@/lib/chat";
import { dayKey } from "@/lib/time";
import type { ChatList } from "./useChat";

const GROUP_COLORS = [
  ["#5378de", "Blue"], ["#755ad2", "Violet"], ["#bb4187", "Pink"], ["#ac692d", "Amber"], ["#23826d", "Green"], ["#727b91", "Slate"],
] as const;

function tintColor(tint: string) {
  return /^#[\da-f]{6}$/i.test(tint) ? tint : GROUP_COLORS[0][0];
}

interface Props {
  list?: ChatList;
  archived?: ChatList;
  problem?: unknown;
  archiveProblem?: unknown;
  onReload: () => void;
  onReloadArchive: () => void;
  selected: string | null;
  onSelect: (id: string, message?: string) => void;
  onNew: () => void;
  timezone: string;
}

function Section({ name, children, icon, initial = true }: { name: string; children: ReactNode; icon?: ReactNode; initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="chat-thread-section">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="chat-section-name">
        <ChevronIcon width={13} height={13} className={open ? "rotate-90" : ""} /> {icon}{name}
      </button>
      {open && children}
    </section>
  );
}

function Row({ session, selected, choose, menu }: {
  session: ChatSession; selected: boolean; choose: () => void; menu: () => void;
}) {
  // Unread is a bold title with a dot, like mail. Only what needs a word gets one.
  const status = session.waiting ? "Waiting for you" : session.running ? "Working" : "";
  return (
    <li className="chat-thread" data-active={selected} data-unread={!status && session.unread ? "" : undefined}>
      <button type="button" className="chat-thread-select" aria-current={selected ? "true" : undefined} onClick={choose}>
        <span className="chat-thread-title">{session.title || "New chat"}</span>
        {status && <small className="chat-thread-status" data-status={status}>{status}</small>}
      </button>
      <button type="button" className="icon-btn chat-thread-menu" aria-label={"Options for " + (session.title || "New chat")} onClick={menu}>
        <DotsIcon width={17} height={17} />
      </button>
    </li>
  );
}

export function Threads({ list, archived, problem, archiveProblem, onReload, onReloadArchive, selected, onSelect, onNew, timezone }: Props) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [needle, setNeedle] = useState("");
  const [dialog, setDialog] = useState<{ mode: "chat"; item: ChatSession } | { mode: "group"; item: ChatGroup | null } | null>(null);
  const [deleted, setDeleted] = useState<string[]>([]);
  const found = useSWR<ChatSearchHit[]>(needle ? "/chat/search?q=" + encodeURIComponent(needle) : null);
  const hidden = new Set(deleted);
  const active = (list?.sessions ?? []).filter((session) => !hidden.has(session.id) && !session.archived);
  const groups = (list?.groups ?? []).slice().sort((a, b) => a.order - b.order);
  const pinned = active.filter((session) => session.pinned);
  const recent = active.filter((session) => !session.group_id && !session.pinned);
  const days = Map.groupBy(recent, (session) => dayKey(new Date(session.updated), timezone));
  const now = new Date();
  const today = dayKey(now, timezone);
  const titleHits = query.trim() ? [...active, ...(archived?.sessions ?? [])].filter((session) =>
    !hidden.has(session.id) && session.title.toLowerCase().includes(query.trim().toLowerCase()),
  ) : [];
  const resultHits = needle === query.trim() ? found.data?.filter((hit) => !hidden.has(hit.session_id)) : null;
  const formatDay = new Intl.DateTimeFormat(undefined, { timeZone: timezone, month: "long", day: "numeric", year: "numeric" });

  useEffect(() => {
    const timeout = setTimeout(() => setNeedle(query.trim()), 180);
    return () => clearTimeout(timeout);
  }, [query]);

  function deleteChat(session: ChatSession) {
    setDialog(null);
    setDeleted((all) => all.includes(session.id) ? all : [...all, session.id]);
    if (selected === session.id) onNew();
    const show = () => setDeleted((all) => all.filter((id) => id !== session.id));
    // Wait out the undo toast before calling the permanent delete route.
    const timer = setTimeout(async () => {
      try {
        await api(chatPath(session.id), { method: "DELETE" });
        onReload();
        onReloadArchive();
      } catch (error) {
        show();
        toast({ message: "Couldn’t delete the chat. " + errorMessage(error), tone: "error" });
      }
    }, 6200);
    toast({ message: "Chat deleted", actionLabel: "Undo", onAction: () => {
      clearTimeout(timer);
      show();
      if (selected === session.id) onSelect(session.id);
    } });
  }

  function rows(items: ChatSession[]) {
    return <ul>{items.map((session) => (
      <Row key={session.id} session={session} selected={session.id === selected} choose={() => onSelect(session.id)}
        menu={() => setDialog({ mode: "chat", item: session })} />
    ))}</ul>;
  }

  return (
    <div className="chat-thread-panel">
      <div className="chat-thread-top">
        <button type="button" className="btn btn-primary chat-new" onClick={onNew}><PlusIcon width={18} height={18} /> New chat</button>
        <button type="button" className="icon-btn" title="New group" aria-label="New group" onClick={() => setDialog({ mode: "group", item: null })}><FolderIcon width={19} height={19} /></button>
      </div>
      <label className="chat-thread-search">
        <SearchIcon width={18} height={18} /><input type="search" placeholder="Search chats" aria-label="Search chats" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="chat-thread-scroll">
        {query.trim() ? (
          <div className="chat-search-results">
            {titleHits.length > 0 && rows(titleHits)}
            {resultHits?.filter((hit) => hit.message_id || !titleHits.some((session) => session.id === hit.session_id)).map((hit, index) => (
              <button type="button" key={hit.session_id + hit.message_id + index} onClick={() => onSelect(hit.session_id, hit.message_id)}>
                <strong>{hit.title}</strong><small>{hit.excerpt}</small>
              </button>
            ))}
            {!resultHits && !found.error && <p className="chat-thread-note" role="status"><Spinner /> Searching…</p>}
            {resultHits?.length === 0 && titleHits.length === 0 && <p className="chat-thread-note">No chats matched.</p>}
            {found.error && <p className="chat-thread-note" role="alert">Couldn’t search. <button type="button" className="btn" onClick={() => void found.mutate()}>Try again</button></p>}
          </div>
        ) : (
          <>
            {!list && !problem && <p className="chat-thread-note" role="status"><Spinner /> Loading chats…</p>}
            {problem && <p className="chat-thread-note" role="alert">Couldn’t load chats. <button type="button" className="btn" onClick={onReload}>Try again</button></p>}
            {!!pinned.length && <Section name="Pinned">{rows(pinned)}</Section>}
            {!!groups.length && (
              <div className="chat-groups" aria-label="Chat groups">
                {groups.map((group) => {
                  const chats = active.filter((session) => session.group_id === group.id && !session.pinned);
                  return (
                    <div key={group.id} className="chat-group">
                      <button type="button" className="icon-btn chat-group-menu" aria-label={"Options for " + group.name} onClick={() => setDialog({ mode: "group", item: group })}><DotsIcon width={17} height={17} /></button>
                      <Section name={group.name} icon={<span className="chat-group-color" style={{ backgroundColor: tintColor(group.tint) }} />}>
                        {chats.length ? rows(chats) : <p className="chat-thread-note">No chats in this group.</p>}
                      </Section>
                    </div>
                  );
                })}
              </div>
            )}
            {[...days].map(([date, sessions]) => (
              <Section name={date === today ? "Today" : formatDay.format(new Date(sessions[0]!.updated))} key={date}>{rows(sessions)}</Section>
            ))}
            {list && !active.length && !groups.length && <p className="chat-thread-note">Your chats will appear here.</p>}
            <Section name="Archived" initial={false}>
              {archiveProblem
                ? <p className="chat-thread-note" role="alert">Couldn’t load archived chats. <button type="button" className="btn" onClick={onReloadArchive}>Try again</button></p>
                : !archived ? <p className="chat-thread-note" role="status"><Spinner /> Loading…</p>
                  : archived.sessions.some((session) => !hidden.has(session.id)) ? rows(archived.sessions.filter((session) => !hidden.has(session.id)))
                    : <p className="chat-thread-note">No archived chats.</p>}
            </Section>
          </>
        )}
      </div>
      {dialog?.mode === "chat" && <ChatMenu session={dialog.item} groups={groups} close={() => setDialog(null)}
        remove={() => deleteChat(dialog.item)} saved={() => { onReload(); onReloadArchive(); }} />}
      {dialog?.mode === "group" && <GroupMenu group={dialog.item} groups={groups} close={() => setDialog(null)}
        saved={() => { onReload(); onReloadArchive(); }} />}
    </div>
  );
}

function ChatMenu({ session, groups, close, remove, saved }: {
  session: ChatSession; groups: ChatGroup[]; close: () => void; remove: () => void; saved: () => void;
}) {
  const [title, setTitle] = useState(session.title);
  const [group, setGroup] = useState(session.group_id ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function patch(body: Partial<ChatSession>) {
    setBusy(true);
    setProblem("");
    try {
      await api(chatPath(session.id), { method: "PATCH", body });
      saved();
      close();
    } catch (error) {
      setProblem("Couldn’t save. " + errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet label={session.title || "New chat"} width="26rem" onClose={close}>
      <form className="chat-menu-form" onSubmit={(event) => {
        event.preventDefault();
        void patch({ title: title.trim(), group_id: group || null });
      }}>
        <label>Chat name <input className="field" value={title} maxLength={120} data-autofocus required onChange={(event) => setTitle(event.target.value)} /></label>
        <label>Group <select className="field" value={group} onChange={(event) => setGroup(event.target.value)}>
          <option value="">No group</option>
          {groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <button type="submit" className="btn btn-primary" disabled={busy || !title.trim() || (title.trim() === session.title && group === (session.group_id ?? ""))}>Save changes</button>
      </form>
      <div className="chat-menu-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void patch({ pinned: !session.pinned })}>{session.pinned ? "Unpin" : "Pin chat"}</button>
        <button type="button" className="btn" disabled={busy} onClick={() => void patch({ archived: !session.archived })}>{session.archived ? "Restore from archive" : "Archive"}</button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={remove}>Delete chat</button>
      </div>
      {problem && <p className="mt-3 text-danger" role="alert">{problem}</p>}
    </Sheet>
  );
}

function GroupMenu({ group, groups, close, saved }: { group: ChatGroup | null; groups: ChatGroup[]; close: () => void; saved: () => void }) {
  const [name, setName] = useState(group?.name ?? "");
  const [folder, setFolder] = useState(group?.folder ?? "");
  const [tint, setTint] = useState(tintColor(group?.tint ?? ""));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [confirm, setConfirm] = useState(false);
  const at = groups.findIndex((item) => item.id === group?.id);
  const address = (id: string) => "/chat/groups/" + encodeURIComponent(id);

  async function save(action: "save" | "delete" | "up" | "down") {
    setBusy(true);
    setProblem("");
    try {
      if (action === "save") {
        await api(group ? address(group.id) : "/chat/groups", {
          method: group ? "PATCH" : "POST", body: { name: name.trim(), folder: folder.trim(), tint },
        });
      } else if (group && action === "delete") {
        await api(address(group.id), { method: "DELETE" });
      } else if (group) {
        const other = groups[at + (action === "up" ? -1 : 1)];
        if (!other) return;
        await api(address(group.id), { method: "PATCH", body: { order: other.order } });
        try {
          await api(address(other.id), { method: "PATCH", body: { order: group.order } });
        } catch (error) {
          await api(address(group.id), { method: "PATCH", body: { order: group.order } }).catch(() => {});
          throw error;
        }
      }
      saved();
      close();
    } catch (error) {
      saved();
      setProblem("Couldn’t update the group. " + errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet label={group ? "Edit group" : "New group"} width="27rem" onClose={close}>
      <form className="chat-menu-form" onSubmit={(event) => { event.preventDefault(); void save("save"); }}>
        <label>Name <input className="field" required data-autofocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} /></label>
        <label>Working folder <input className="field" value={folder} onChange={(event) => setFolder(event.target.value)} placeholder="Optional folder on this machine" /></label>
        <div className="chat-group-swatches" role="group" aria-label="Group colour">
          {GROUP_COLORS.map(([color, label]) => (
            <button type="button" key={color} className="icon-btn" aria-label={label} aria-pressed={tint === color} onClick={() => setTint(color)}><span style={{ backgroundColor: color }} /></button>
          ))}
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{group ? "Save group" : "Create group"}</button>
      </form>
      {group && <div className="chat-menu-actions">
        <button type="button" className="btn" disabled={busy || at <= 0} onClick={() => void save("up")}>Move up</button>
        <button type="button" className="btn" disabled={busy || at < 0 || at >= groups.length - 1} onClick={() => void save("down")}>Move down</button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setConfirm(true)}>Delete group</button>
      </div>}
      {confirm && <div className="chat-menu-actions" role="alert">
        <p>The chats in this group will be kept.</p>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void save("delete")}>Delete group</button>
        <button type="button" className="btn" onClick={() => setConfirm(false)}>Cancel</button>
      </div>}
      {problem && <p className="mt-3 text-danger" role="alert">{problem}</p>}
    </Sheet>
  );
}
