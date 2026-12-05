"use client";

import type { AgentsState } from "@thirdeye/contract/agents";
import type { ChatMessage, ChatSend, ChatSession, FileRef } from "@thirdeye/contract/chat";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { type ClipboardEvent, type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { chatHref, chatPath, messageInput, pageContext } from "@/lib/chat";
import { usePageModels } from "@/lib/page-models";
import { ModelPicker } from "../chat/ModelPicker";
import { Transcript } from "../chat/Transcript";
import { useAttachments, useVoice } from "../chat/useAttachments";
import { type ChatOptions, DEFAULT_CHAT_OPTIONS, useChatSession, usePendingTurns } from "../chat/useChat";
import { CheckIcon, ClipIcon, CloseIcon, MicIcon, PlusIcon, SendIcon, SparkIcon, StopIcon } from "../icons";
import { useToast } from "../Toast";
import { Spinner } from "../ui";
import { useDictation } from "./useDictation";

interface Handoff {
  text: string;
  files?: FileRef[];
  send?: boolean;
}

const OPEN = "thirdeye:ask";

/** Any page can put words in the box, with or without attachments. */
export function askAgent(input: string | Handoff) {
  window.dispatchEvent(new CustomEvent<Handoff>(OPEN, { detail: typeof input === "string" ? { text: input } : input }));
}

interface Scope {
  name: string;
  /** What you would most likely type here. Tab fills it in. */
  hint: string;
  fill: string;
  ideas: string[];
}

const SCOPES: Record<string, Scope> = {
  today: { name: "Today", hint: "what should I do now?", fill: "What should I do now?", ideas: ["Plan my day", "What is waiting on me?", "What did I forget?"] },
  todos: { name: "To-dos", hint: "add a to-do", fill: "Add a to-do: ", ideas: ["What should I do first?", "Clean up this list", "What can wait?"] },
  memory: { name: "Memory", hint: "remember that…", fill: "Remember that ", ideas: ["What do you know about me?", "What did I decide lately?", "Find loose ends"] },
  capture: { name: "Capture", hint: "what did I throw in lately?", fill: "What did I throw in lately?", ideas: ["Sort these out", "Which ones belong together?"] },
  heartbeat: { name: "Heartbeat", hint: "what did you find?", fill: "What did you find lately?", ideas: ["Why did you add that?", "What changed since yesterday?"] },
};
const OTHER: Scope = { name: "This page", hint: "ask about this page", fill: "What is this about?", ideas: ["Sum this up", "Anything I should do here?"] };

const nothing: ChatMessage[] = [];

/** The box at the bottom of every page. It knows what is on screen. Its answer floats above it. */
export function Composer({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const toast = useToast();
  const [, first, second] = pathname.split("/");
  const page = first === "tool" && second ? `tool:${second}` : first || "today";
  const scope = SCOPES[page] ?? OTHER;

  const agents = useSWR<AgentsState>("/agents");
  const [sessions, setSessions] = useState<Record<string, string | undefined>>({});
  const id = sessions[page] ?? null;
  const detail = useChatSession(id);
  const turns = usePendingTurns(id, detail.data?.messages);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const pageModels = usePageModels();
  const own = pageModels.models[page];
  const options: ChatOptions = { ...DEFAULT_CHAT_OPTIONS, model: own?.model ?? "", effort: own?.effort ?? "" };
  const [text, setText] = useState("");
  const [kept, setKept] = useState<FileRef[]>([]);
  const [sending, setSending] = useState(false);
  const attachments = useAttachments();
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const say = useCallback((words: string) => setText((old) => (old.trimEnd() ? `${old.trimEnd()} ${words}` : words)), []);
  const voiceOn = !!agents.data?.features.voice;
  const voice = useVoice(voiceOn, say);
  // Without a model that listens, the browser may still be able to write down what you say.
  const dictation = useDictation(say);
  const listening = voice.status === "recording" || dictation.listening;

  const messages = detail.data?.messages ?? nothing;
  const session = detail.data?.session;
  const running = !!session?.running || turns.pending.some((turn) => !turn.error);
  const asked = turns.pending.at(-1)?.input.text || messages.findLast((message) => message.role === "user");
  const askedText = typeof asked === "string" ? asked : asked ? messageInput(asked).text || "Files" : "";
  const failed = !running && (!!messages.at(-1)?.error || turns.pending.some((turn) => turn.error));
  const panel = !!id && !!shown[page];
  const hasFiles = attachments.items.length > 0 || kept.length > 0;
  const uploading = attachments.items.some((item) => !item.saved);
  const expanded = open || !!text || hasFiles || listening;
  const ready = (!!text.trim() || hasFiles) && !uploading && !sending && voice.status !== "transcribing";

  const focus = useCallback(() => {
    onOpen();
    requestAnimationFrame(() => box.current?.focus());
  }, [onOpen]);

  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);

  async function send(input: Pick<ChatSend, "text" | "files">, retryKey?: string): Promise<boolean> {
    setSending(true);
    try {
      let target = id;
      if (!target) {
        const made = await api<ChatSession>("/chat/sessions", { method: "POST", body: { origin: "page", ...options } });
        detail.seed(made);
        target = made.id;
        setSessions((all) => ({ ...all, [page]: made.id }));
      }
      setShown((all) => ({ ...all, [page]: true }));
      await turns.send(target, { ...input, ...options, context: pageContext(page, scope.name, new URLSearchParams(params.toString())) }, retryKey);
      return true;
    } catch (error) {
      toast({ message: `Not sent. ${errorMessage(error)}`, tone: "error" });
      return false;
    } finally {
      setSending(false);
    }
  }

  async function submit(event?: FormEvent | KeyboardEvent) {
    event?.preventDefault();
    if (!ready) return;
    dictation.stop();
    const words = text.trim();
    const keys = attachments.items.map((item) => item.key);
    const files = [...kept, ...attachments.items.flatMap((item) => item.saved ?? [])];
    setText("");
    setKept([]);
    if (await send({ text: words, files: files.map((file) => file.id) })) attachments.remove(keys);
    else {
      // Nothing is lost: it all comes back.
      setText((now) => now || words);
      setKept((now) => (now.length ? now : files.filter((file) => !attachments.items.some((item) => item.saved?.id === file.id))));
    }
  }

  const stop = () => id && void api(`${chatPath(id)}/stop`, { method: "POST" }).then(() => turns.clearQueued(id), (error) => toast({ message: errorMessage(error), tone: "error" }));
  const hide = () => setShown((all) => ({ ...all, [page]: false }));
  const fresh = () => {
    setSessions((all) => ({ ...all, [page]: undefined }));
    focus();
  };

  const latest = useRef({ send, focus });
  latest.current = { send, focus };
  useEffect(() => {
    // "/" jumps here from anywhere.
    const key = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== "/" || event.ctrlKey || event.metaKey || target.closest("input, textarea, select, dialog, [contenteditable]")) return;
      event.preventDefault();
      latest.current.focus();
    };
    const ask = (event: Event) => {
      const { text: words, files = [], send: now } = (event as CustomEvent<Handoff>).detail;
      if (now) return void latest.current.send({ text: words, files: files.map((file) => file.id) });
      setText(words);
      setKept(files);
      latest.current.focus();
    };
    document.addEventListener("keydown", key);
    window.addEventListener(OPEN, ask);
    return () => {
      document.removeEventListener("keydown", key);
      window.removeEventListener(OPEN, ask);
    };
  }, []);

  // Seen here counts as read.
  const patch = detail.patch;
  useEffect(() => {
    if (panel && session?.unread) void patch(session.id, { unread: false }).catch(() => {});
  }, [panel, session?.unread, session?.id, patch]);

  const permission = useCallback(
    async (part: string, option: string) => {
      if (!id) return false;
      try {
        await api(`${chatPath(id)}/permission`, { method: "POST", body: { part_id: part, option_id: option } });
        return true;
      } catch (error) {
        toast({ message: errorMessage(error), tone: "error" });
        return false;
      }
    },
    [id, toast],
  );
  const before = (message: ChatMessage) => (message.role === "user" ? message : messages.slice(0, messages.indexOf(message)).findLast((m) => m.role === "user"));
  const edit = (message: ChatMessage) => {
    const original = before(message);
    if (!original) return;
    setText(messageInput(original).text);
    setKept(original.parts.flatMap((part) => (part.type === "file" ? [part.file] : [])));
    focus();
  };
  const retry = (message: ChatMessage) => {
    const original = before(message);
    if (original) void send(messageInput(original));
  };

  const paste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files];
    if (!files.length) return;
    event.preventDefault();
    attachments.attach(files);
  };

  return (
    <div
      data-open={expanded || panel ? "" : undefined}
      className="composer"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (running) return void stop();
        if (panel) return hide();
        box.current?.blur();
        onClose();
      }}
      onBlur={(event) => {
        // Keep it open when only the window lost focus, a menu of ours has it, or something is half typed.
        const to = event.relatedTarget as HTMLElement | null;
        if (event.currentTarget.contains(to) || to?.closest(".model-panel") || !document.hasFocus()) return;
        if (!text && !hasFiles) onClose();
      }}
    >
      {panel && (
        <section aria-label="Answer" className="composer-answer float">
          <header className="flex shrink-0 items-center gap-2.5 py-1.5 pr-1.5 pl-4">
            <span className="composer-state" data-state={running ? "busy" : failed ? "failed" : session?.waiting ? "asks" : "done"}>
              {running ? (
                <SparkIcon width={15} height={15} className="animate-spin [animation-duration:3s]" />
              ) : failed ? (
                <CloseIcon width={14} height={14} strokeWidth={2.6} />
              ) : (
                <CheckIcon width={15} height={15} strokeWidth={2.6} />
              )}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm text-muted">{askedText}</span>
            <Link href={chatHref(id)} className="btn btn-quiet px-3 max-sm:hidden">
              Open in Chat
            </Link>
            <button type="button" className="icon-btn" aria-label="Start over" title="Start over" onClick={fresh}>
              <PlusIcon width={18} height={18} />
            </button>
            <button type="button" className="icon-btn" aria-label="Close the answer" title="Close" onClick={hide}>
              <CloseIcon width={18} height={18} />
            </button>
          </header>
          {detail.data ? (
            <Transcript
              key={id}
              messages={messages}
              running={!!session?.running}
              waiting={!!session?.waiting}
              onEdit={edit}
              onRetry={retry}
              onAnotherModel={edit}
              onPermission={permission}
            >
              {turns.pending
                .filter((turn) => turn.error)
                .map((turn) => (
                  <div key={turn.key} role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
                    Not sent. {turn.error}
                    <button type="button" className="btn mt-2 min-h-9" onClick={() => void send(turn.input, turn.key)}>
                      Try again
                    </button>
                  </div>
                ))}
              {running && messages.at(-1)?.role !== "assistant" && (
                <p className="flex items-center gap-2 px-1 py-2 text-sm text-muted">
                  <Spinner /> Thinking…
                </p>
              )}
            </Transcript>
          ) : (
            <p className="flex items-center gap-2 px-5 pt-1 pb-5 text-sm text-muted">
              <Spinner /> One moment…
            </p>
          )}
        </section>
      )}

      {open && !panel && !text && !hasFiles && (
        <div className="no-bar pointer-events-auto flex max-w-full animate-[pop_0.3s_var(--ease)] gap-2 overflow-x-auto p-1">
          {scope.ideas.map((idea) => (
            <button
              key={idea}
              type="button"
              // Keeps focus in the box, so it does not fold away before the tap lands.
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => void send({ text: idea })}
              className="float min-h-11 shrink-0 rounded-full px-4 text-sm transition-transform hover:-translate-y-0.5"
            >
              {idea}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={submit}
        aria-label="Ask or tell 3rdEye"
        className={`float composer-box ${expanded ? "composer-wide" : ""}`}
        onDragOver={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          attachments.attach([...event.dataTransfer.files]);
          focus();
        }}
      >
        {hasFiles && (
          <ul className="flex w-full flex-wrap gap-2 px-2 pt-1 pb-2">
            {kept.map((file) => (
              <li key={file.id} className="tile flex items-center gap-2 rounded-2xl pl-3 text-sm">
                <span className="max-w-36 truncate">{file.name}</span>
                <button type="button" className="icon-btn" aria-label={`Remove ${file.name}`} onClick={() => setKept((all) => all.filter((other) => other !== file))}>
                  <CloseIcon width={15} height={15} />
                </button>
              </li>
            ))}
            {attachments.items.map((item) => (
              <li key={item.key} className={`tile relative flex items-center gap-2 overflow-hidden rounded-2xl p-1 pr-0 text-sm ${item.error ? "text-danger" : ""}`} title={item.error}>
                {item.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.preview} alt="" className="size-10 rounded-xl object-cover" />
                ) : (
                  <ClipIcon width={18} height={18} className="ml-2" />
                )}
                <span className="max-w-36 truncate">{item.error ?? item.file.name}</span>
                <button type="button" className="icon-btn" aria-label={`Remove ${item.file.name}`} onClick={() => attachments.remove([item.key])}>
                  <CloseIcon width={15} height={15} />
                </button>
                {item.progress !== null && <span className="absolute inset-x-0 bottom-0 h-1 origin-left bg-accent" style={{ transform: `scaleX(${item.progress / 100})` }} />}
              </li>
            ))}
          </ul>
        )}

        <div className={`relative min-w-0 ${expanded ? "w-full px-2.5 pt-1" : "order-2 flex-1"}`}>
          <textarea
            ref={box}
            rows={1}
            aria-label={`Ask or tell 3rdEye, about ${scope.name}`}
            enterKeyHint="send"
            className="block max-h-40 min-h-11 w-full resize-none bg-transparent py-2.5 leading-6 outline-none [field-sizing:content]"
            value={text}
            onFocus={onOpen}
            onPaste={paste}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Tab" && !event.shiftKey && !text && !hasFiles) {
                event.preventDefault();
                setText(scope.fill);
              } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) void submit(event);
            }}
          />
          {!text && (
            <span aria-hidden="true" className={`pointer-events-none absolute top-2.5 flex items-center gap-2 leading-6 whitespace-nowrap text-muted ${expanded ? "left-2.5" : "left-0"}`}>
              {listening ? "Listening…" : voice.status === "transcribing" ? "Writing down what you said…" : scope.hint}
              {!listening && <kbd className="hidden rounded-lg border border-line bg-surface-2 px-1.5 font-sans text-xs leading-5 sm:inline">{open ? "Tab" : "/"}</kbd>}
            </span>
          )}
        </div>

        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            attachments.attach([...(event.target.files ?? [])]);
            event.target.value = "";
            focus();
          }}
        />
        <button type="button" className={`icon-btn ${expanded ? "" : "order-1"}`} aria-label="Attach files" title="Attach files" onClick={() => picker.current?.click()}>
          <ClipIcon width={20} height={20} />
        </button>
        {expanded && (
          <div className="min-w-0 flex-1">
            <ModelPicker agents={agents.data} role="page" value={options.model} effort={options.effort} side="top" onChange={(model, effort) => void pageModels.save(page, { model, effort })} />
          </div>
        )}

        <div className={`flex items-center ${expanded ? "" : "order-3"}`}>
          {(voiceOn || dictation.supported) && (
            <button
              type="button"
              aria-pressed={listening}
              aria-label={listening ? "Done talking" : "Speak"}
              title={listening ? "Done" : "Speak"}
              disabled={voice.status === "starting" || voice.status === "transcribing"}
              onClick={() => {
                onOpen();
                if (voiceOn) void voice.toggle();
                else dictation.toggle();
              }}
              className={`icon-btn ${listening ? "bg-danger-soft! text-danger!" : ""}`}
            >
              {voice.status === "transcribing" ? <Spinner /> : <MicIcon width={20} height={20} className={listening ? "animate-pulse" : ""} />}
            </button>
          )}
          {running && !text && !hasFiles ? (
            <button type="button" aria-label="Stop" title="Stop (Esc)" onClick={stop} className="composer-send">
              <StopIcon width={16} height={16} />
            </button>
          ) : (
            <button type="submit" aria-label="Send" title="Send (Enter)" disabled={!ready} className="composer-send">
              {sending ? <Spinner /> : <SendIcon width={20} height={20} strokeWidth={2.2} />}
            </button>
          )}
        </div>
        {voice.problem && (
          <p role="alert" className="w-full px-3 pb-1.5 text-sm text-danger">
            {voice.problem}
          </p>
        )}
        {expanded && agents.data && !agents.data.features.chat && (
          <p className="w-full px-3 pb-1.5 text-sm text-muted">
            No AI is connected yet.{" "}
            <Link href="/settings#ai" className="text-accent underline">
              Connect yours
            </Link>
          </p>
        )}
      </form>
    </div>
  );
}
