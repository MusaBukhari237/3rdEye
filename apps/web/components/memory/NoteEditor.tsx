"use client";

import type { MemoryNote } from "@thirdeye/contract";
import { type KeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSWRConfig } from "swr";
import { api, ApiError, errorMessage } from "@/lib/api";
import { KEYS } from "@/lib/hooks";
import { type Block, joinBlocks, properties, splitBlocks, toggleCheckbox } from "@/lib/memory";
import { PlusIcon } from "../icons";
import { Markdown } from "../Markdown";
import { useToast } from "../Toast";

const SLASH: { label: string; hint: string; insert: string }[] = [
  { label: "Heading", hint: "Big title", insert: "## " },
  { label: "Small heading", hint: "Section title", insert: "### " },
  { label: "Checklist", hint: "Things to tick", insert: "- [ ] " },
  { label: "List", hint: "Bullet points", insert: "- " },
  { label: "Numbered list", hint: "1, 2, 3", insert: "1. " },
  { label: "Quote", hint: "Stand out", insert: "> " },
  { label: "Link a note", hint: "[[Note name]]", insert: "[[" },
  { label: "Divider", hint: "A line", insert: "---" },
];

/** One block being typed: the raw Markdown, sized like the text around it. */
function BlockEditor({
  value,
  noteNames,
  onChange,
  onDone,
  onSplit,
  onRemoveEmpty,
  onMove,
}: {
  value: string;
  noteNames: string[];
  onChange: (value: string) => void;
  onDone: () => void;
  onSplit: (before: string, after: string) => void;
  onRemoveEmpty: () => void;
  onMove: (step: -1 | 1) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [pick, setPick] = useState(0);
  const [caret, setCaret] = useState(value.length);
  const moveTo = useRef<number | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
    // In the same step as the new text, so the next letter typed lands in the right place.
    if (moveTo.current !== null) element.setSelectionRange(moveTo.current, moveTo.current);
    moveTo.current = null;
  }, [value]);

  useEffect(() => {
    ref.current?.focus();
    ref.current?.setSelectionRange(value.length, value.length);
    // Only when the block opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const before = value.slice(0, caret);
  const slash = /^\/(\w*)$/.exec(value);
  const open = /\[\[([^\]\n]*)$/.exec(before);
  const options = slash
    ? SLASH.filter((o) => o.label.toLowerCase().includes(slash[1]!.toLowerCase())).map((o) => ({ label: o.label, hint: o.hint, apply: () => place(o.insert, o.insert.length) }))
    : open
      ? noteNames
          .filter((n) => n.toLowerCase().includes(open[1]!.toLowerCase()))
          .slice(0, 7)
          .map((name) => ({
            label: name,
            hint: "",
            apply: () => {
              const head = `${before.slice(0, before.length - open[1]!.length)}${name}]]`;
              place(head + value.slice(caret).replace(/^\]\]/, ""), head.length);
            },
          }))
      : [];
  const at = Math.min(pick, options.length - 1);

  function place(next: string, position: number) {
    moveTo.current = position;
    onChange(next);
    setCaret(position);
    setPick(0);
  }

  function key(event: KeyboardEvent<HTMLTextAreaElement>) {
    const element = event.currentTarget;
    if (event.nativeEvent.isComposing) return;
    if (options.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      return setPick((at + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
    }
    if (options.length && (event.key === "Enter" || event.key === "Tab")) {
      event.preventDefault();
      return options[at]!.apply();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return onDone();
    }
    if (event.key === "Backspace" && !value) {
      event.preventDefault();
      return onRemoveEmpty();
    }
    if (event.key === "ArrowUp" && element.selectionStart === 0 && element.selectionEnd === 0) {
      event.preventDefault();
      return onMove(-1);
    }
    if (event.key === "ArrowDown" && element.selectionStart === value.length) {
      event.preventDefault();
      return onMove(1);
    }
    if (event.key !== "Enter" || event.shiftKey) return;

    const start = element.selectionStart;
    const end = element.selectionEnd;
    if (/^\s{0,3}(`{3,}|~{3,}|---|\|)/.test(value)) return; // code, frontmatter and tables keep plain line breaks
    const line = value.slice(value.lastIndexOf("\n", start - 1) + 1, start);
    const item = /^(\s*)([-*+]|(\d+)[.)])(\s+)(\[[ xX]\]\s+)?/.exec(line);
    event.preventDefault();
    if (item) {
      // An empty item ends the list, like in Notion.
      if (line.trim() === item[0].trim()) return onSplit(value.slice(0, start - line.length).replace(/\n$/, ""), value.slice(end).replace(/^\n/, ""));
      const marker = item[3] ? `${Number(item[3]) + 1}${item[2]!.slice(-1)}` : item[2]!;
      const next = `\n${item[1]}${marker}${item[4]}${item[5] ? "[ ] " : ""}`;
      return place(value.slice(0, start) + next + value.slice(end), start + next.length);
    }
    onSplit(value.slice(0, start).trimEnd(), value.slice(end).trimStart());
  }

  return (
    <div className="relative">
      <textarea
        ref={ref}
        rows={1}
        aria-label="Edit text"
        placeholder="Write, or type / for options"
        spellCheck
        className="block w-full resize-none rounded-2xl bg-accent-soft px-3 py-2 leading-relaxed outline-none ring-2 ring-accent/50"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setCaret(event.target.selectionStart);
          setPick(0);
        }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onKeyDown={key}
        onBlur={onDone}
      />
      {options.length > 0 && (
        <ul role="listbox" aria-label="Options" className="menu absolute top-full left-0 z-20 mt-1.5 max-h-72 w-72 max-w-full overflow-y-auto p-1.5">
          {options.map((option, i) => (
            <li
              key={option.label}
              role="option"
              aria-selected={i === at}
              onPointerDown={(event) => event.preventDefault()}
              onClick={option.apply}
              className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 text-sm ${i === at ? "bg-accent-soft" : "hover:bg-surface-2"}`}
            >
              <span className="truncate">{option.label}</span>
              <span className="shrink-0 text-xs text-muted">{option.hint}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type SaveState = "saved" | "saving" | "unsaved" | "conflict";

/** A note as blocks: read it like a page, click any part to change it. Saves by itself. */
export function NoteEditor({ note, noteNames, onState }: { note: MemoryNote; noteNames: string[]; onState: (state: SaveState) => void }) {
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const [blocks, setBlocks] = useState<Block[]>(() => splitBlocks(note.content));
  const [editing, setEditing] = useState<number | null>(null);
  const [conflict, setConflict] = useState<MemoryNote | null>(null);
  const base = useRef({ content: note.content, hash: note.hash });
  const latest = useRef(blocks);
  latest.current = blocks;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef<Promise<void> | null>(null);
  const report = useRef(onState);
  report.current = onState;

  const change = (next: Block[]) => {
    latest.current = next;
    setBlocks(next);
    report.current("unsaved");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(), 900);
  };

  const save = useCallback(
    async (force = false): Promise<void> => {
      clearTimeout(timer.current);
      if (running.current) await running.current;
      const content = joinBlocks(latest.current);
      if (content === base.current.content) return report.current("saved");
      report.current("saving");
      running.current = (async () => {
        try {
          const saved = await api<MemoryNote>("/memory/note", {
            method: "PUT",
            body: { path: note.path, content, ...(force ? {} : { base_hash: base.current.hash }) },
          });
          base.current = { content, hash: saved.hash };
          setConflict(null);
          report.current(joinBlocks(latest.current) === content ? "saved" : "unsaved");
          void mutate(`/memory/note?path=${encodeURIComponent(note.path)}`, saved, { revalidate: false });
          void mutate(KEYS.memoryTree);
          void mutate(KEYS.memoryGraph);
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            report.current("conflict");
            const current = await api<MemoryNote>(`/memory/note?path=${encodeURIComponent(note.path)}`).catch(() => null);
            if (current) setConflict(current);
          } else {
            report.current("unsaved");
            toast({ message: `Note not saved yet. ${errorMessage(error)}`, tone: "error" });
          }
        }
      })();
      await running.current;
      running.current = null;
    },
    [mutate, note.path, toast],
  );

  // Save what is left when leaving the note or the page.
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (joinBlocks(latest.current) === base.current.content) return;
      void save();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("beforeunload", leave);
      void save();
    };
  }, [save]);

  // Someone else (an agent, Obsidian) changed the note: show it, unless something here is unsaved.
  useEffect(() => {
    if (note.hash === base.current.hash) return;
    if (joinBlocks(latest.current) !== base.current.content) return;
    base.current = { content: note.content, hash: note.hash };
    const next = splitBlocks(note.content);
    latest.current = next;
    setBlocks(next);
    setEditing(null);
  }, [note]);

  const gapFor = (text: string) => (/^#{1,6}\s/.test(text) ? "\n\n" : "\n\n");

  function insertAfter(index: number, text = "") {
    const list = [...latest.current];
    const previous = list[index];
    if (previous && !/\n\s*\n/.test(previous.gap)) list[index] = { ...previous, gap: gapFor(previous.text) };
    list.splice(index + 1, 0, { text, gap: index + 1 < latest.current.length ? "\n\n" : "\n" });
    change(list);
    setEditing(index + 1);
  }

  function finish(index: number) {
    setEditing((current) => (current === index ? null : current));
    // Typing a blank line makes two blocks; an empty block goes away.
    const list = latest.current.flatMap((block, i) => (i === index ? (block.text.trim() ? splitBlocks(block.text).map((b, n, all) => (n === all.length - 1 ? { ...b, gap: block.gap } : b)) : []) : [block]));
    if (list.length !== latest.current.length) change(list);
    void save();
  }

  const front = useMemo(() => (blocks[0]?.text.startsWith("---\n") ? properties(blocks[0].text) : null), [blocks]);

  return (
    <div>
      {conflict && (
        <div role="alert" className="mb-5 rounded-3xl bg-danger-soft p-4">
          <p className="font-medium">This note changed somewhere else while you were typing.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" onClick={() => void save(true)}>
              Keep mine
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                base.current = { content: conflict.content, hash: conflict.hash };
                latest.current = splitBlocks(conflict.content);
                setBlocks(latest.current);
                setConflict(null);
                onState("saved");
              }}
            >
              Take the other one
            </button>
          </div>
          <details className="mt-3 text-sm">
            <summary className="min-h-8">See the other version</summary>
            <pre className="mt-2 max-h-60 overflow-auto rounded-2xl bg-surface-2 p-3 font-sans whitespace-pre-wrap">{conflict.content}</pre>
          </details>
        </div>
      )}

      <div className="space-y-1">
        {blocks.map((block, i) =>
          editing === i ? (
            <BlockEditor
              key={`edit-${i}`}
              value={block.text}
              noteNames={noteNames}
              onChange={(text) => change(latest.current.map((b, n) => (n === i ? { ...b, text } : b)))}
              onDone={() => finish(i)}
              onSplit={(before, after) => {
                const list = [...latest.current];
                const current = list[i]!;
                list.splice(i, 1, ...(before ? [{ text: before, gap: "\n\n" }] : []), { text: after, gap: current.gap || "\n" });
                change(list);
                setEditing(before ? i + 1 : i);
              }}
              onRemoveEmpty={() => {
                change(latest.current.filter((_, n) => n !== i));
                setEditing(i > 0 ? i - 1 : null);
              }}
              onMove={(step) => {
                const next = i + step;
                if (next >= 0 && next < latest.current.length) setEditing(next);
              }}
            />
          ) : i === 0 && front ? (
            <button key="front" type="button" onClick={() => setEditing(0)} className="tile mb-4 block w-full px-4 py-3 text-left text-sm">
              <span className="sr-only">Edit properties. </span>
              {front.map(([name, value]) => (
                <span key={name} className="flex gap-4 py-0.5">
                  <span className="w-28 shrink-0 truncate text-muted">{name}</span>
                  <span className="min-w-0 break-words">{value || "—"}</span>
                </span>
              ))}
              {front.length === 0 && <span className="text-muted">Properties</span>}
            </button>
          ) : (
            <div key={`${i}-${block.text.slice(0, 24)}`} className="group relative">
              <button
                type="button"
                className="icon-btn absolute top-0 -left-11 hidden opacity-0 group-hover:opacity-100 focus-visible:opacity-100 @2xl:grid"
                aria-label="Add below"
                title="Add below"
                onClick={() => insertAfter(i)}
              >
                <PlusIcon width={18} height={18} />
              </button>
              <div
                role="button"
                tabIndex={0}
                aria-label={`Edit: ${block.text.replace(/[#*_[\]>`-]/g, "").trim().slice(0, 80)}`}
                className="-mx-3 cursor-text rounded-2xl px-3 py-1.5 transition-colors hover:bg-surface-2"
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
                  event.preventDefault();
                  setEditing(i);
                }}
                onClick={(event) => {
                  const target = event.target as HTMLElement;
                  if (target.closest("a") || window.getSelection()?.toString()) return;
                  const box = target.closest("li")?.querySelector<HTMLInputElement>(":scope > input[type=checkbox], :scope > p > input[type=checkbox]");
                  if (box && target.closest("input")) {
                    const boxes = [...event.currentTarget.querySelectorAll("input[type=checkbox]")];
                    change(latest.current.map((b, n) => (n === i ? { ...b, text: toggleCheckbox(b.text, boxes.indexOf(box)) } : b)));
                    return;
                  }
                  setEditing(i);
                }}
              >
                <Markdown checkboxes>{block.text}</Markdown>
              </div>
            </div>
          ),
        )}
      </div>

      <button type="button" className="mt-2 block min-h-24 w-full cursor-text rounded-2xl text-left text-muted opacity-70 hover:opacity-100" onClick={() => insertAfter(blocks.length - 1)}>
        {blocks.length ? "Write more…" : "Empty note. Start writing…"}
      </button>
    </div>
  );
}

export type { SaveState };
