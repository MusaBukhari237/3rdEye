"use client";

import type { AgentName, ChatContext, ProvidersResponse } from "@thirdeye/contract";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { type ClipboardEvent, type FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import useSWR from "swr";
import { useChatStream } from "@/app/(app)/chat/useChatStream";
import { api, errorMessage } from "@/lib/api";
import { KEYS } from "@/lib/hooks";
import { modelGroups } from "@/lib/providers";
import { CheckIcon, ClipIcon, CloseIcon, MicIcon, SendIcon, SparkIcon } from "../icons";
import { Markdown } from "../Markdown";
import { Menu, MenuItem } from "../Menu";
import { useToast } from "../Toast";
import { Spinner } from "../ui";
import { Change, useRefreshData } from "./changes";
import { useDictation } from "./useDictation";

type Effort = "low" | "medium" | "high";
const EFFORTS: { value: Effort; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

interface Scope {
  page: ChatContext["page"];
  agent: AgentName;
  name: string;
  hint: string;
  /** What Tab types for you. */
  fill: string;
  ideas: string[];
}

const TODAY: Scope = {
  page: "today",
  agent: "hq",
  name: "Whole app",
  hint: "add a to-do",
  fill: "Add a to-do: ",
  ideas: ["What should I do first?", "Plan my evening", "What did I miss today?"],
};
const SCOPES: Record<string, Scope> = {
  todos: {
    page: "todos",
    agent: "brain",
    name: "To-dos",
    hint: "add a to-do",
    fill: "Add a to-do: ",
    ideas: ["Which ones can wait?", "What is overdue and why?", "Remind me to call the bank tomorrow at 11"],
  },
  memory: {
    page: "memory",
    agent: "brain",
    name: "Memory",
    hint: "remember that…",
    fill: "Remember that ",
    ideas: ["What do I know about pricing?", "Summarise my open projects", "Add a rule for links"],
  },
  library: {
    page: "library",
    agent: "library",
    name: "Library",
    hint: "what did I save about…",
    fill: "What did I save about ",
    ideas: ["What did I save this week?", "Best ideas on pricing?"],
  },
  capture: { ...TODAY, page: "other", agent: "brain", ideas: [] },
};

const TOOL_WORDS: Record<string, string> = {
  now: "Checking the time",
  todo_list: "Reading your to-dos",
  todo_add: "Adding a to-do",
  todo_update: "Changing a to-do",
  todo_complete: "Finishing a to-do",
  todo_delete: "Removing a to-do",
  memory_search: "Searching your memory",
  memory_read: "Reading a note",
  memory_list: "Looking through your notes",
  memory_append: "Adding to a note",
  memory_write: "Writing a note",
  library_list: "Looking in the Library",
  library_add: "Sending links to the Library",
  capture_list: "Checking captures",
  webfetch: "Reading the page",
};
const toolWords = (tool: string) => TOOL_WORDS[tool.replace(/^home_/, "")] ?? tool;

const MAX_FILE = 6 * 1024 * 1024;

interface Attachment {
  name: string;
  mime: string;
  url: string;
}

const readFile = (file: File) =>
  new Promise<Attachment>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, mime: file.type || "application/octet-stream", url: String(reader.result) });
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}`));
    reader.readAsDataURL(file);
  });

/** Hands words to the composer from any screen. */
export const askAgent = (text: string) => window.dispatchEvent(new CustomEvent("thirdeye:ask", { detail: text }));

/** The composer that floats on every page. On phones it opens from the round button in the nav. */
export function Dock({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const scope = SCOPES[pathname.split("/")[1] ?? ""] ?? TODAY;
  const toast = useToast();
  const refresh = useRefreshData();
  const providers = useSWR<ProvidersResponse>(open ? KEYS.providers : null);

  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [model, setModel] = useState<{ value: string; name: string } | null>(null);
  const [effort, setEffort] = useState<Effort>("medium");
  const [sessions, setSessions] = useState<Partial<Record<AgentName, string>>>({});
  const [active, setActive] = useState<{ id: string; asked: string } | null>(null);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);

  const stream = useChatStream({ onSettled: () => void refresh(), onReconnect: () => void refresh() });
  const live = active ? stream.streams[active.id] : undefined;
  const pending = sending || !!live?.pending;
  const changes = live?.changes ?? [];

  const dictation = useDictation((said) => setText((current) => (current ? `${current.trimEnd()} ${said}` : said)));

  // The page behind the reply follows along while the agent works.
  useEffect(() => {
    if (changes.length) void refresh();
  }, [changes.length, refresh]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [text, open]);

  useLayoutEffect(() => {
    body.current?.scrollTo(0, body.current.scrollHeight);
  }, [live?.text, live?.tools.length, changes.length]);

  const focus = useCallback(() => {
    onOpen();
    requestAnimationFrame(() => box.current?.focus());
  }, [onOpen]);

  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);

  useEffect(() => {
    // "/" jumps to the composer from anywhere.
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== "/" || event.ctrlKey || event.metaKey || target.closest("input, textarea, select, dialog")) return;
      event.preventDefault();
      focus();
    };
    const ask = (event: Event) => {
      setText(String((event as CustomEvent).detail ?? ""));
      focus();
    };
    document.addEventListener("keydown", key);
    window.addEventListener("thirdeye:ask", ask);
    return () => {
      document.removeEventListener("keydown", key);
      window.removeEventListener("thirdeye:ask", ask);
    };
  }, [focus]);

  async function attach(list: Iterable<File>) {
    for (const file of list) {
      if (file.size > MAX_FILE) {
        toast({ message: `${file.name} is too big (6 MB at most).`, tone: "error" });
        continue;
      }
      try {
        const next = await readFile(file);
        setFiles((current) => [...current, next].slice(-5));
      } catch (error) {
        toast({ message: errorMessage(error), tone: "error" });
      }
    }
  }

  function paste(event: ClipboardEvent) {
    const pasted = [...event.clipboardData.files];
    if (!pasted.length) return;
    event.preventDefault();
    void attach(pasted);
  }

  async function send(event?: FormEvent | React.KeyboardEvent, given?: string) {
    event?.preventDefault();
    const message = (given ?? text).trim();
    if ((!message && !files.length) || pending) return;
    const sent = files;
    const agent = scope.agent;
    const todoId = params.get("id");
    const notePath = params.get("note");
    dictation.stop();
    setSending(true);
    setText("");
    setFiles([]);
    let id = sessions[agent];
    try {
      if (!id) {
        id = (await api<{ id: string }>("/chat/sessions", { method: "POST", body: { agent } })).id;
        setSessions((all) => ({ ...all, [agent]: id }));
      }
      setActive({ id, asked: message || sent.map((f) => f.name).join(", ") });
      stream.begin(id);
      await api(`/chat/sessions/${encodeURIComponent(id)}/messages`, {
        method: "POST",
        body: {
          text: message,
          effort,
          ...(sent.length ? { files: sent.map(({ mime, url }) => ({ mime, url })) } : {}),
          ...(model ? { model: model.value } : {}),
          context: { page: scope.page, ...(todoId ? { todo_id: todoId } : {}), ...(notePath ? { note_path: notePath } : {}) },
        },
      });
    } catch (error) {
      if (id) stream.cancel(id);
      // It may have been deleted on the Chat page: start a fresh one next time.
      setSessions((all) => ({ ...all, [agent]: undefined }));
      setActive(null);
      setText((current) => current || message);
      setFiles((current) => (current.length ? current : sent));
      toast({ message: `Not sent. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setSending(false);
    }
  }

  function dismiss() {
    if (active && !pending) stream.cancel(active.id);
    setActive(null);
  }

  const expanded = open || !!text || files.length > 0;
  const groups = modelGroups(providers.data?.providers ?? []);

  return (
    <div
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        if (active && !pending) return dismiss();
        box.current?.blur();
        onClose();
      }}
      onBlur={(event) => {
        // Keep it open when only the window lost focus or something is half typed.
        if (event.currentTarget.contains(event.relatedTarget as Node | null) || !document.hasFocus()) return;
        if (!text && !files.length) onClose();
      }}
      className={`pointer-events-none fixed inset-x-0 bottom-0 z-30 flex-col items-center gap-2.5 px-3 pb-[calc(5.75rem+env(safe-area-inset-bottom))] md:flex md:px-4 md:pb-5 ${
        expanded || active ? "flex" : "hidden"
      }`}
    >
      {active && (
        <section
          aria-label="Agent reply"
          className="float pointer-events-auto flex max-h-[min(26rem,55dvh)] w-full max-w-2xl animate-[pop_0.3s_var(--ease)] flex-col overflow-hidden rounded-[1.75rem]"
        >
          <header className="flex shrink-0 items-center gap-2.5 py-1.5 pr-1.5 pl-4">
            <span
              className={`grid size-7 shrink-0 place-items-center rounded-full ${
                pending ? "bg-accent-soft text-accent" : live?.error ? "bg-danger-soft text-danger" : "bg-lime text-black"
              }`}
            >
              {pending ? (
                <SparkIcon width={15} height={15} className="animate-spin [animation-duration:3s]" />
              ) : live?.error ? (
                <CloseIcon width={14} height={14} strokeWidth={2.6} />
              ) : (
                <CheckIcon width={15} height={15} strokeWidth={2.6} />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm text-muted">{active.asked}</span>
            <Link href={`/chat?s=${encodeURIComponent(active.id)}`} className="btn btn-quiet px-3">
              Open chat
            </Link>
            <button type="button" className="icon-btn" aria-label="Close reply" onClick={dismiss}>
              <CloseIcon width={18} height={18} />
            </button>
          </header>
          <div ref={body} aria-live="polite" aria-busy={pending} className="min-h-0 overflow-y-auto px-4 pb-4">
            {pending && !live?.text && (
              <p className="flex items-center gap-2 py-1 text-sm text-muted">
                <Spinner /> {live?.tools.length ? toolWords(live.tools.at(-1)!) : "Thinking"}…
              </p>
            )}
            {live?.text && <Markdown>{live.text}</Markdown>}
            {live?.error && (
              <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm break-words text-danger">
                {live.error}
              </p>
            )}
            {!pending && !live && <p className="py-1 text-sm text-muted">The reply is in the chat.</p>}
            {changes.length > 0 && (
              <ul className="mt-3 space-y-2">
                {changes.map((change) => (
                  <Change key={change.id} activity={change} />
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {open && !active && !text && scope.ideas.length > 0 && (
        <div className="no-bar pointer-events-auto flex max-w-full animate-[pop_0.3s_var(--ease)] gap-2 overflow-x-auto p-1">
          {scope.ideas.map((idea) => (
            <button
              key={idea}
              type="button"
              // Keeps focus in the box, so it does not fold away before the tap lands.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => void send(undefined, idea)}
              className="float min-h-11 shrink-0 rounded-full px-4 text-sm"
            >
              {idea}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={send}
        aria-label={`${scope.name} agent`}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          void attach(event.dataTransfer.files);
        }}
        className={`float pointer-events-auto flex w-full flex-wrap items-end p-1.5 transition-[max-width] duration-300 ease-[var(--ease)] ${
          expanded ? "max-w-2xl rounded-[1.75rem]" : "max-w-md rounded-[2rem]"
        }`}
      >
        {files.length > 0 && (
          <ul className="flex w-full flex-wrap gap-2 px-2 pt-1 pb-2">
            {files.map((file, i) => (
              <li key={i} className="tile flex items-center gap-2 rounded-2xl p-1 pr-0 text-sm">
                {file.mime.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={file.url} alt="" className="size-10 rounded-xl object-cover" />
                ) : (
                  <ClipIcon width={18} height={18} className="ml-2" />
                )}
                <span className="max-w-36 truncate">{file.name}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => setFiles((all) => all.filter((_, n) => n !== i))}
                >
                  <CloseIcon width={15} height={15} />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className={`relative min-w-0 ${expanded ? "w-full px-2.5 pt-1" : "order-2 flex-1"}`}>
          <textarea
            ref={box}
            rows={1}
            aria-label={`Ask or tell the ${scope.name} agent`}
            aria-describedby={text ? undefined : "dock-hint"}
            enterKeyHint="send"
            className="block min-h-11 w-full resize-none bg-transparent py-2.5 leading-6 outline-none"
            value={text}
            onFocus={onOpen}
            onPaste={paste}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Tab" && !event.shiftKey && !text && !files.length) {
                event.preventDefault();
                setText(scope.fill);
              } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) void send(event);
            }}
          />
          {!text && (
            <span
              id="dock-hint"
              className={`pointer-events-none absolute top-2.5 flex items-center gap-2 leading-6 text-muted ${expanded ? "left-2.5" : "left-0"}`}
            >
              {scope.hint}
              <kbd className="hidden rounded-lg border border-line bg-surface-2 px-1.5 font-sans text-xs leading-5 sm:inline">
                {open ? "Tab" : "/"}
              </kbd>
            </span>
          )}
        </div>

        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            void attach([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
        <button
          type="button"
          className={`icon-btn ${expanded ? "" : "order-1"}`}
          aria-label="Attach files"
          title="Attach files"
          onClick={() => picker.current?.click()}
        >
          <ClipIcon width={20} height={20} />
        </button>
        {expanded && <span className="min-w-0 flex-1 self-center truncate px-1 text-sm text-muted">{scope.name}</span>}

        <div className={`flex items-center ${expanded ? "" : "order-3"}`}>
          {expanded && (
            <Menu
              label="Model and effort"
              side="top"
              width="w-72"
              triggerClass="btn btn-quiet gap-1.5 px-3"
              trigger={
                <>
                  <SparkIcon width={16} height={16} className="shrink-0" />
                  <span className="max-w-28 truncate">{model?.name ?? "Auto"}</span>
                  <span className="opacity-75">{EFFORTS.find((e) => e.value === effort)?.label}</span>
                </>
              }
            >
              {(close) => (
                <>
                  <div role="group" aria-label="Effort" className="mb-1.5 flex gap-1 rounded-2xl bg-surface-2 p-1">
                    {EFFORTS.map((level) => (
                      <button
                        key={level.value}
                        type="button"
                        aria-pressed={effort === level.value}
                        onClick={() => setEffort(level.value)}
                        className={`min-h-10 flex-1 rounded-xl text-sm ${effort === level.value ? "bg-ink text-ink-fg" : "text-muted"}`}
                      >
                        {level.label}
                      </button>
                    ))}
                  </div>
                  <MenuItem
                    active={!model}
                    onClick={() => {
                      setModel(null);
                      close();
                    }}
                  >
                    Auto <span className="ml-auto text-xs text-muted">from Settings</span>
                  </MenuItem>
                  {groups.flatMap((group) =>
                    group.models.map((option) => (
                      <MenuItem
                        key={option.value}
                        active={model?.value === option.value}
                        onClick={() => {
                          setModel(option);
                          close();
                        }}
                      >
                        <span className="truncate">{option.name}</span>
                        <span className="ml-auto shrink-0 text-xs text-muted">{group.name}</span>
                      </MenuItem>
                    )),
                  )}
                </>
              )}
            </Menu>
          )}
          {dictation.supported && (
            <button
              type="button"
              aria-pressed={dictation.listening}
              aria-label={dictation.listening ? "Stop listening" : "Speak"}
              title="Speak"
              onClick={dictation.toggle}
              className={`icon-btn ${dictation.listening ? "bg-danger-soft! text-danger!" : ""}`}
            >
              <MicIcon width={20} height={20} className={dictation.listening ? "animate-pulse" : ""} />
            </button>
          )}
          <button
            type="submit"
            aria-label="Send"
            disabled={pending || (!text.trim() && !files.length)}
            className="grid size-11 shrink-0 place-items-center rounded-full bg-ink text-ink-fg transition-transform active:scale-90 disabled:opacity-35"
          >
            {pending ? <Spinner /> : <SendIcon width={20} height={20} strokeWidth={2.2} />}
          </button>
        </div>
      </form>
    </div>
  );
}
