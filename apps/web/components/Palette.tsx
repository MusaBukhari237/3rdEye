"use client";

import type { LibraryItem, MemoryLink } from "@thirdeye/contract";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { coverOf, gistOf } from "@/lib/cover";
import { KEYS, useTodos } from "@/lib/hooks";
import { compareTodos } from "@/lib/todos";
import { askAgent } from "./agent/Dock";
import { BookIcon, BrainIcon, ChatIcon, InboxIcon, NoteIcon, SearchIcon, SettingsIcon, SparkIcon, SunIcon, TodoIcon } from "./icons";
import { Sheet } from "./Sheet";

interface Hit {
  id: string;
  title: string;
  detail: string;
  icon: ReactNode;
  go: () => void;
}

const PAGES = [
  ["/", "Today", SunIcon],
  ["/todos", "To-dos", TodoIcon],
  ["/memory", "Memory", BrainIcon],
  ["/library", "Library", BookIcon],
  ["/chat", "Chat", ChatIcon],
  ["/capture", "Capture inbox", InboxIcon],
  ["/settings", "Settings", SettingsIcon],
] as const;

/** Ctrl+K: find anything, or hand the words to the agent. */
export function Palette({ canAsk, onClose }: { canAsk: boolean; onClose: () => void }) {
  const router = useRouter();
  const todos = useTodos();
  const library = useSWR<LibraryItem[]>(KEYS.library);
  const [q, setQ] = useState("");
  const [needle, setNeedle] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setNeedle(q.trim()), 150);
    return () => clearTimeout(timer);
  }, [q]);
  const notes = useSWR<MemoryLink[]>(needle.length > 1 ? `/memory/search?q=${encodeURIComponent(needle)}` : null, {
    keepPreviousData: true,
  });

  const hits = useMemo<Hit[]>(() => {
    const word = q.trim().toLowerCase();
    const visit = (href: string) => () => {
      onClose();
      router.push(href);
    };
    const has = (...parts: string[]) => parts.some((part) => part?.toLowerCase().includes(word));

    const pages = PAGES.filter(([, name]) => !word || has(name)).map(([href, name, Icon]) => ({
      id: href,
      title: name,
      detail: "Page",
      icon: <Icon width={20} height={20} />,
      go: visit(href),
    }));
    if (!word) return pages;

    const found = (todos.data ?? [])
      .filter((t) => has(t.title, t.gist, t.description, t.project))
      .sort(compareTodos)
      .slice(0, 7)
      .map((t) => ({
        id: t.id,
        title: t.title,
        detail: t.status === "done" ? "Done" : gistOf(t) || t.project || "To-do",
        // eslint-disable-next-line @next/next/no-img-element
        icon: <img src={coverOf(t).src} alt="" className="size-10 rounded-xl object-cover" />,
        go: visit(`/todos?id=${encodeURIComponent(t.id)}`),
      }));
    const written = (notes.data ?? []).slice(0, 6).map((n) => ({
      id: n.path,
      title: n.title,
      detail: n.excerpt || n.path,
      icon: <NoteIcon width={20} height={20} />,
      go: visit(`/memory?note=${encodeURIComponent(n.path)}`),
    }));
    const saved = (library.data ?? [])
      .filter((i) => i.status === "done" && has(i.title, i.summary, i.topic))
      .slice(0, 4)
      .map((i) => ({
        id: i.id,
        title: i.title,
        detail: `Library, ${i.topic || i.department}`,
        icon: <BookIcon width={20} height={20} />,
        go: visit(`/library?item=${encodeURIComponent(i.id)}`),
      }));
    const ask = {
      id: "ask",
      title: `Ask: ${q.trim()}`,
      detail: "Hand this to the agent",
      icon: <SparkIcon width={20} height={20} />,
      go: () => {
        onClose();
        // After the dialog has given focus back.
        setTimeout(() => askAgent(q.trim()), 0);
      },
    };
    return [...found, ...written, ...saved, ...pages, ...(canAsk ? [ask] : [])];
  }, [q, todos.data, notes.data, library.data, canAsk, onClose, router]);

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
          aria-label="Search to-dos, notes and pages"
          placeholder="To-dos, notes, pages…"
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
      <ul ref={list} id="palette-list" role="listbox" aria-label="Results" className="max-h-[min(28rem,60dvh)] overflow-y-auto p-2">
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
            <span className="min-w-0">
              <span className="block truncate">{hit.title}</span>
              <span className="block truncate text-sm text-muted">{hit.detail}</span>
            </span>
          </li>
        ))}
        {hits.length === 0 && <li className="p-6 text-center text-muted">Nothing found.</li>}
      </ul>
    </Sheet>
  );
}
