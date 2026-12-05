"use client";

import type { MemoryLink } from "@thirdeye/contract";
import type { ChatSearchHit } from "@thirdeye/contract/chat";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { chatHref } from "@/lib/chat";
import { gistOf, thumbOf } from "@/lib/cover";
import { useTodos } from "@/lib/hooks";
import { useNav } from "@/lib/nav";
import { useCommands } from "@/lib/shortcuts";
import { compareTodos } from "@/lib/todos";
import { askAgent } from "./agent/Composer";
import { ChatIcon, HeartIcon, NoteIcon, SearchIcon, SettingsIcon, SparkIcon, StoreIcon } from "./icons";
import { NavIcon } from "./NavIcon";
import { Sheet } from "./Sheet";
import { Thumb } from "./Thumb";
import { useToast } from "./Toast";

interface Hit {
  id: string;
  title: string;
  detail: string;
  keys?: string;
  icon: ReactNode;
  go: () => void;
}

const PLACES = [
  ["/heartbeat", "Heartbeat", HeartIcon],
  ["/tools", "Tools", StoreIcon],
  ["/settings", "Settings", SettingsIcon],
] as const;

/** Ctrl+K: find anything, do anything, or hand the words to your AI. */
export function Palette({ canAsk, onClose }: { canAsk: boolean; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const todos = useTodos();
  const nav = useNav();
  const commands = useCommands();
  const [q, setQ] = useState("");
  const [needle, setNeedle] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setNeedle(q.trim()), 150);
    return () => clearTimeout(timer);
  }, [q]);
  const search = (path: string) => (needle.length > 1 ? `${path}?q=${encodeURIComponent(needle)}` : null);
  const notes = useSWR<MemoryLink[]>(search("/memory/search"), { keepPreviousData: true });
  const chats = useSWR<ChatSearchHit[]>(search("/chat/search"), { keepPreviousData: true });

  const hits = useMemo<Hit[]>(() => {
    const word = q.trim().toLowerCase();
    // After the dialog has given focus back.
    const later = (run: () => void) => () => {
      onClose();
      setTimeout(run, 0);
    };
    const visit = (href: string) => later(() => router.push(href));
    const has = (...parts: string[]) => parts.some((part) => part?.toLowerCase().includes(word));

    const pages: Hit[] = [
      ...nav.items.map((item) => ({
        id: item.id,
        title: item.label,
        detail: item.tool?.manifest.tagline ?? "Page",
        icon: <NavIcon name={item.icon} width={20} height={20} />,
        go: visit(item.href),
      })),
      ...PLACES.map(([href, title, Icon]) => ({ id: href, title, detail: "Page", icon: <Icon width={20} height={20} />, go: visit(href) })),
    ].filter((hit) => !word || has(hit.title, hit.detail));
    if (!word) return pages;

    const own: Hit[] = commands
      .filter((command) => command.id !== "app.search" && has(command.title))
      .map((command) => ({
        id: command.id,
        title: command.title,
        detail: "Do it now",
        keys: command.keys,
        icon: <SparkIcon width={20} height={20} />,
        go: later(command.run),
      }));
    const fromTools: Hit[] = nav.items.flatMap(({ tool }) =>
      (tool?.manifest.commands ?? [])
        .filter((command) => has(command.title))
        .map((command) => ({
          id: `${tool!.id}.${command.id}`,
          title: command.title,
          detail: tool!.manifest.name,
          icon: <NavIcon name={command.icon ?? tool!.manifest.icon} width={20} height={20} />,
          go: later(() => {
            api(`/tools/${tool!.id}/command`, { method: "POST", body: { id: command.id } }).catch((error) =>
              toast({ message: `${command.title} didn't work. ${errorMessage(error)}`, tone: "error" }),
            );
          }),
        })),
    );
    const found = (todos.data ?? [])
      .filter((t) => has(t.title, t.gist, t.description, t.project))
      .sort(compareTodos)
      .slice(0, 7)
      .map((t) => ({
        id: t.id,
        title: t.title,
        detail: t.status === "done" ? "Done" : gistOf(t) || t.project || "To-do",
        icon: (
          <span className="relative isolate size-10 overflow-hidden rounded-xl">
            <Thumb thumb={thumbOf(t)} />
          </span>
        ),
        go: visit(`/todos?id=${encodeURIComponent(t.id)}`),
      }));
    const written = (notes.data ?? []).slice(0, 6).map((n) => ({
      id: n.path,
      title: n.title,
      detail: n.excerpt || n.path,
      icon: <NoteIcon width={20} height={20} />,
      go: visit(`/memory?note=${encodeURIComponent(n.path)}`),
    }));
    const said = (chats.data ?? []).slice(0, 4).map((c) => ({
      id: `${c.session_id}:${c.message_id}`,
      title: c.title || "Chat",
      detail: c.excerpt,
      icon: <ChatIcon width={20} height={20} />,
      go: visit(chatHref(c.session_id, c.message_id)),
    }));
    const ask = {
      id: "ask",
      title: `Ask: ${q.trim()}`,
      detail: "Hand this to your AI",
      icon: <SparkIcon width={20} height={20} />,
      go: later(() => (canAsk ? askAgent(q.trim()) : router.push(`/chat?ask=${encodeURIComponent(q.trim())}`))),
    };
    return [...[...own, ...fromTools].slice(0, 5), ...found, ...written, ...said, ...pages, ask];
  }, [q, todos.data, notes.data, chats.data, nav.items, commands, canAsk, onClose, router, toast]);

  useEffect(() => setIndex(0), [q]);
  const at = Math.min(index, hits.length - 1);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  return (
    <Sheet label="Search" bare onClose={onClose}>
      <div className="flex shrink-0 items-center gap-3 border-b border-line px-5">
        <SearchIcon className="shrink-0 text-muted" />
        <input
          data-autofocus
          role="combobox"
          aria-expanded={hits.length > 0}
          aria-controls="palette-list"
          aria-activedescendant={hits[at] ? `hit-${at}` : undefined}
          aria-label="Search everything"
          placeholder="Find or do anything"
          autoComplete="off"
          className="min-h-16 min-w-0 flex-1 bg-transparent text-lg! outline-none"
          value={q}
          onChange={(event) => setQ(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (hits.length) setIndex((at + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              hits[at]?.go();
            }
          }}
        />
        <button type="button" className="chip min-h-8" onClick={onClose}>
          Esc
        </button>
      </div>
      <ul ref={list} id="palette-list" role="listbox" aria-label="Results" className="max-h-[min(30rem,62dvh)] overflow-y-auto p-2">
        {hits.map((hit, i) => (
          <li
            key={hit.id}
            id={`hit-${i}`}
            role="option"
            aria-selected={i === at}
            onPointerMove={() => setIndex(i)}
            onClick={hit.go}
            className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl px-3 ${i === at ? "bg-accent-soft" : ""}`}
          >
            <span className="grid size-10 shrink-0 place-items-center text-muted">{hit.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{hit.title}</span>
              <span className="block truncate text-sm text-muted">{hit.detail}</span>
            </span>
            {hit.keys && <kbd className="chip shrink-0">{hit.keys.replaceAll("+", " ")}</kbd>}
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
