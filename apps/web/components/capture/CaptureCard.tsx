"use client";

import type { Capture } from "@thirdeye/contract/live";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CAPTURE_STATE, type Captures } from "@/lib/captures";
import { chatHref } from "@/lib/chat";
import { useNow, useSettings } from "@/lib/hooks";
import { formatWhen } from "@/lib/time";
import { ChatIcon, CheckIcon, ClipIcon, CloseIcon, DotsIcon, MicIcon, NoteIcon, PencilIcon, RepeatIcon, SendIcon, SparkIcon, TodoIcon, TrashIcon } from "../icons";
import { Markdown } from "../Markdown";
import { Menu, MenuItem } from "../Menu";
import { useToast } from "../Toast";
import { Spinner } from "../ui";

const LINK_ICON = { todo: TodoIcon, memory: NoteIcon, chat: ChatIcon, tool: SparkIcon } as const;

function hrefOf({ kind, ref }: Capture["links"][number]): string {
  const id = encodeURIComponent(ref);
  return kind === "todo" ? `/todos?id=${id}` : kind === "memory" ? `/memory?note=${id}` : kind === "chat" ? `/chat?s=${id}` : `/tool/${id}`;
}

/** Long text folds. Addresses in it are links, shortened so they never push the card apart. */
function Words({ text, quiet, said }: { text: string; quiet: boolean; said: boolean }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 320 || text.split("\n").length > 6;
  return (
    <div className={quiet ? "text-sm text-muted" : ""}>
      <div className={`wrap-anywhere whitespace-pre-wrap ${long && !open ? "line-clamp-5" : ""}`}>
        {said && <MicIcon width={14} height={14} className="mr-1.5 inline-block align-[-2px]" role="img" aria-label="You said" aria-hidden={false} />}
        {text.split(/(https?:\/\/[^\s<>"']+)/g).map((part, i) =>
          i % 2 ? (
            <a key={i} href={part} title={part} target="_blank" rel="noopener noreferrer" className="text-accent underline decoration-accent/40 underline-offset-3">
              {part.replace(/^https?:\/\/(www\.)?/, "").replace(/^(.{48}).{6,}$/, "$1…")}
            </a>
          ) : (
            part
          ),
        )}
      </div>
      {long && (
        <button type="button" className="mt-1 min-h-8 text-sm font-medium text-accent" onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

function Files({ capture }: { capture: Capture }) {
  const of = (type: string) => capture.files.filter((file) => file.mime.startsWith(type));
  const pictures = of("image/");
  const sounds = of("audio/");
  const others = capture.files.filter((file) => !/^(image|audio)\//.test(file.mime));
  const url = (path: string) => `/api/proxy${path}`;
  return (
    <>
      {pictures.length > 0 && (
        <div className={`mt-3 grid gap-1.5 overflow-hidden rounded-2xl ${pictures.length > 1 ? "grid-cols-2" : ""}`}>
          {pictures.slice(0, 4).map((file, i) => (
            <a key={file.id} href={url(file.url)} target="_blank" rel="noreferrer" className={`relative block overflow-hidden bg-surface-2 ${pictures.length > 1 ? "aspect-[4/3]" : "max-h-64"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url(file.url)} alt={file.name} loading="lazy" className="size-full object-cover" />
              {i === 3 && pictures.length > 4 && <span className="absolute inset-0 grid place-items-center bg-black/55 text-xl font-medium text-white">+{pictures.length - 4}</span>}
            </a>
          ))}
        </div>
      )}
      {sounds.map((file) => (
        <audio key={file.id} controls preload="none" src={url(file.url)} className="mt-3 h-11 w-full" />
      ))}
      {others.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {others.map((file) => (
            <li key={file.id} className="max-w-full min-w-0">
              <a href={url(file.url)} className="chip min-h-8 px-3" target="_blank" rel="noreferrer">
                <ClipIcon width={14} height={14} className="shrink-0" /> <span className="truncate">{file.name}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function CaptureCard({
  capture,
  captures,
  picked,
  picking,
  onPick,
}: {
  capture: Capture;
  captures: Captures;
  picked: boolean;
  /** Several are being picked: show a tick box. */
  picking: boolean;
  onPick: () => void;
}) {
  const { timezone } = useSettings();
  const router = useRouter();
  const toast = useToast();
  const now = useNow();
  const [answer, setAnswer] = useState("");
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const state = CAPTURE_STATE[capture.status];
  const words = capture.content || capture.transcript;

  const process = async (reply?: string) => {
    setBusy(true);
    await captures.process(capture.id, reply);
    setBusy(false);
  };
  const openChat = async () => {
    const chat = await captures.toChat(capture.id);
    if (chat) router.push(chatHref(chat.id));
  };
  const remove = async () => {
    if (!(await captures.remove(capture.id))) return;
    toast({
      message: "Capture deleted.",
      actionLabel: "Undo",
      onAction: () => void captures.add({ content: capture.content, files: capture.files.map((file) => file.id), from: capture.from, process: false }),
    });
  };

  const actions: [typeof ChatIcon, string, () => void][] = [
    [ChatIcon, "Open in Chat", () => void openChat()],
    [SparkIcon, capture.status === "done" ? "Look at it again" : "Figure it out now", () => void process()],
    [PencilIcon, "Edit", () => setDraft(capture.content)],
    [CheckIcon, "Pick several", onPick],
    capture.status === "dismissed"
      ? [RepeatIcon, "Bring back", () => void captures.patch(capture.id, { status: "new" })]
      : [CloseIcon, "Set aside", () => void captures.patch(capture.id, { status: "dismissed" })],
  ];

  return (
    <li className="card min-w-0 p-4" aria-busy={state.tone === "busy"}>
      <header className="mb-2 flex min-h-8 items-center gap-2 text-sm">
        {picking && <input type="checkbox" checked={picked} onChange={onPick} aria-label={`Pick “${capture.title || words.slice(0, 40)}”`} className="size-5 accent-[var(--accent)]" />}
        <span className="capture-state" data-tone={state.tone}>
          {state.label}
        </span>
        <span className="min-w-0 truncate text-muted">{formatWhen(capture.created_at, timezone, now)}</span>
        <span className="-mr-1.5 ml-auto">
          <Menu label="More" trigger={<DotsIcon width={20} height={20} />} triggerClass="icon-btn size-9" width="w-56">
            {(close) => (
              <>
                {actions.map(([Icon, label, go]) => (
                  <MenuItem
                    key={label}
                    onClick={() => {
                      close();
                      go();
                    }}
                  >
                    <Icon width={18} height={18} /> {label}
                  </MenuItem>
                ))}
                <MenuItem
                  danger
                  onClick={() => {
                    close();
                    void remove();
                  }}
                >
                  <TrashIcon width={18} height={18} /> Delete
                </MenuItem>
              </>
            )}
          </Menu>
        </span>
      </header>

      {capture.title && <h3 className="mb-1 text-lg leading-snug font-medium text-balance">{capture.title}</h3>}
      {draft !== null ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setDraft(null);
            if (draft !== capture.content) void captures.patch(capture.id, { content: draft });
          }}
        >
          <textarea autoFocus className="field min-h-28 rounded-2xl p-3" value={draft} aria-label="Capture" onChange={(event) => setDraft(event.target.value)} />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="btn btn-quiet" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save
            </button>
          </div>
        </form>
      ) : (
        words && <Words text={words} quiet={!!capture.title} said={!capture.content} />
      )}
      <Files capture={capture} />

      {capture.note && (
        <div className="capture-note" data-tone={state.tone}>
          <Markdown>{capture.note}</Markdown>
        </div>
      )}
      {capture.links.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {capture.links.map((link) => {
            const Icon = LINK_ICON[link.kind];
            return (
              <li key={`${link.kind}${link.ref}`} className="max-w-full min-w-0">
                <Link href={hrefOf(link)} className="chip min-h-8 bg-accent-soft! px-3 text-accent!">
                  <Icon width={14} height={14} className="shrink-0" /> <span className="truncate">{link.title}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {capture.status === "waiting" && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (answer.trim()) void process(answer.trim());
          }}
        >
          <input className="field" placeholder="Your answer" aria-label="Your answer" value={answer} onChange={(event) => setAnswer(event.target.value)} />
          <button type="submit" className="btn btn-primary px-4" disabled={!answer.trim() || busy} aria-label="Answer">
            {busy ? <Spinner /> : <SendIcon width={18} height={18} />}
          </button>
        </form>
      )}
      {capture.status === "failed" && (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void process()}>
            {busy && <Spinner />} Try again
          </button>
          <button type="button" className="btn" onClick={() => void openChat()}>
            Open in Chat
          </button>
        </div>
      )}
    </li>
  );
}
