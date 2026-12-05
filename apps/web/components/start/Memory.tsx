"use client";

import type { AgentsState } from "@thirdeye/contract/agents";
import type { FileRef } from "@thirdeye/contract/chat";
import type { ImportRun, ImportSource } from "@thirdeye/contract/live";
import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { formatSeconds, recordingName, useRecorder } from "@/lib/recorder";
import { uploadFile } from "@/lib/upload";
import { CheckIcon, ClipIcon, CloseIcon, FolderIcon, MicIcon, NoteIcon, SparkIcon, TodoIcon } from "../icons";
import { LiveMap } from "../memory/LiveMap";
import { Levels } from "../shell/Voice";
import { Thumb } from "../Thumb";
import { useToast } from "../Toast";
import { Spinner } from "../ui";
import { type StepProps, StepHead } from "./Steps";

const LOGO: Partial<Record<ImportSource["kind"], string>> = { claude: "claude", codex: "openai", cursor: "cursor", obsidian: "obsidian", sticky_notes: "windows" };

function Sources({ onStarted }: { onStarted: () => void }) {
  const sources = useSWR<ImportSource[]>("/import/sources");
  const agents = useSWR<AgentsState>("/agents");
  const toast = useToast();
  const recorder = useRecorder();
  const input = useRef<HTMLInputElement>(null);
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [text, setText] = useState("");
  const [files, setFiles] = useState<FileRef[]>([]);
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(0);
  const recording = recorder.state === "on" || recorder.state === "paused";

  const on = (source: ImportSource) => !(off[source.id] ?? !source.suggested);
  const chosen = (sources.data ?? []).filter(on);
  const anything = chosen.length > 0 || text.trim() !== "" || files.length > 0 || folder.trim() !== "";

  async function upload(list: File[]) {
    setBusy((n) => n + list.length);
    for (const file of list) {
      try {
        const ref = await uploadFile(file);
        setFiles((all) => [...all, ref]);
      } catch (error) {
        toast({ message: `${file.name} wasn't added. ${errorMessage(error)}`, tone: "error" });
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }

  async function finishTalking() {
    const sound = await recorder.stop();
    if (sound) await upload([new File([sound.blob], recordingName(sound.blob), { type: sound.blob.type })]);
  }

  async function start() {
    setBusy((n) => n + 1);
    try {
      await api("/import", { method: "POST", body: { sources: chosen.map((source) => source.id), text: text.trim(), files: files.map((file) => file.id), folders: folder.trim() ? [folder.trim()] : [] } });
      onStarted();
    } catch (error) {
      toast({ message: `That didn't start. ${errorMessage(error)}`, tone: "error" });
      setBusy((n) => n - 1);
    }
  }

  return (
    <>
      <StepHead title="Let it get to know you">Your other AIs already know a lot about you. Bring it here, and add what they don&apos;t know.</StepHead>
      <div className="mx-auto mt-8 grid w-full max-w-5xl items-start gap-4 lg:grid-cols-2">
        <section aria-label="Found on this computer" className="rise card rounded-[2rem] p-4" style={{ "--i": 1 } as CSSProperties}>
          <h2 className="px-2 pt-1 pb-3 text-lg font-medium">Found here</h2>
          {!sources.data && !sources.error && (
            <p className="flex items-center gap-3 px-2 pb-4 text-muted">
              <Spinner /> Looking for memories
            </p>
          )}
          {(sources.data?.length === 0 || sources.error) && <p className="px-2 pb-4 text-muted">Nothing found on this computer. Tell me about yourself instead, or add files.</p>}
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {sources.data?.map((source) => (
              <li key={source.id}>
                <label className="flex min-h-16 cursor-pointer items-center gap-3.5 rounded-2xl px-2 hover:bg-surface-2">
                  <span className="relative isolate size-12 shrink-0 overflow-hidden rounded-2xl">
                    <Thumb thumb={LOGO[source.kind] ? { kind: "logos", from: LOGO[source.kind]! } : { kind: "art", name: source.kind === "folder" ? "document" : "writing" }} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{source.name}</span>
                    <span className="block truncate text-sm text-muted" title={source.where}>
                      {source.detail}
                    </span>
                  </span>
                  <input type="checkbox" className="switch" checked={on(source)} onChange={() => setOff((all) => ({ ...all, [source.id]: on(source) }))} />
                </label>
              </li>
            ))}
          </ul>
          <p className="px-2 pt-3 text-sm text-muted">Only read, never changed. Passwords and keys are left out.</p>
        </section>

        <section aria-label="Tell me more" className="rise card flex flex-col rounded-[2rem] p-4" style={{ "--i": 2 } as CSSProperties}>
          <h2 className="px-2 pt-1 pb-2 text-lg font-medium">Tell me more</h2>
          {recording ? (
            <div className="grid min-h-44 place-items-center gap-3 rounded-3xl bg-surface-2 p-4">
              <p className="num text-4xl font-medium">{formatSeconds(recorder.seconds)}</p>
              <Levels levels={recorder.levels} className="h-12 w-full text-[#ff3355]" />
            </div>
          ) : (
            <textarea
              className="field min-h-44 resize-none rounded-3xl p-4"
              placeholder="What do you do? What are you working on? Who matters? What do you keep forgetting?"
              aria-label="About you"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={`btn ${recording ? "btn-danger-solid" : ""}`} disabled={recorder.state === "starting"} onClick={() => (recording ? void finishTalking() : void recorder.start())}>
              {recording ? <CheckIcon width={18} height={18} /> : <MicIcon width={18} height={18} />} {recording ? "Done" : "Just talk"}
            </button>
            <button type="button" className="btn" onClick={() => input.current?.click()}>
              <ClipIcon width={18} height={18} /> Files or an export
            </button>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                void upload([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </div>
          {recorder.error && <p className="mt-2 px-2 text-sm text-danger">{recorder.error}</p>}
          <label className="mt-3 flex items-center gap-3 rounded-full bg-surface-2 pl-4">
            <FolderIcon width={18} height={18} className="shrink-0 text-muted" />
            <input className="min-h-11 min-w-0 flex-1 bg-transparent pr-4 outline-none" placeholder="A folder with notes, such as D:\Notes" aria-label="A folder with notes" value={folder} onChange={(event) => setFolder(event.target.value)} />
          </label>
          {files.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {files.map((file) => (
                <li key={file.id} className="chip min-h-9 pr-0">
                  <span className="max-w-40 truncate">{file.name}</span>
                  <button type="button" className="icon-btn size-9" aria-label={`Remove ${file.name}`} onClick={() => setFiles((all) => all.filter((other) => other !== file))}>
                    <CloseIcon width={13} height={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className="mt-7 text-center">
        <button type="button" className="btn btn-primary min-h-13 px-8" disabled={!anything || busy > 0 || recording || !agents.data?.features.chat} onClick={() => void start()}>
          {busy > 0 ? <Spinner /> : <SparkIcon width={18} height={18} />} Build my memory
        </button>
        {agents.data && !agents.data.features.chat && <p className="mt-3 text-sm text-muted">Connect an AI first. It does the reading.</p>}
      </div>
    </>
  );
}

const FEED_ICON = { read: FolderIcon, note: NoteIcon, link: SparkIcon, todo: TodoIcon, learned: SparkIcon } as const;

/** After an import: what it took away, each one easy to correct, and what it couldn't read and why. */
function Learned({ run }: { run: ImportRun }) {
  const learned = run.feed.filter((item) => item.kind === "learned" && !/^Saved \d+ notes|^There was nothing new/.test(item.title));
  const saved = run.feed.filter((item) => (item.kind === "note" || item.kind === "todo") && item.path);
  const skipped = run.feed.filter((item) => item.kind === "read" && /^(Skipped|Could not|Reached)/.test(item.title));
  if (!learned.length && !saved.length && !skipped.length) return null;
  return (
    <div className="start-learned rise mx-auto mt-6 grid max-w-2xl gap-3">
      {learned.length > 0 && (
        <section className="card p-5">
          <h3 className="mb-1 text-lg font-medium">What I learned</h3>
          <p className="mb-3 text-sm text-muted">Tap the ones that aren&apos;t quite right and say how it is.</p>
          <ul className="grid gap-2">{learned.map((item) => <Fact key={item.at + item.title} text={item.title} />)}</ul>
        </section>
      )}
      {saved.length > 0 && (
        <details className="card p-5">
          <summary className="cursor-pointer font-medium">What I saved <span className="text-muted">({saved.length})</span></summary>
          <ul className="mt-3 grid gap-1">
            {saved.slice(-30).map((item) => (
              <li key={item.at + item.title}>
                <a className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-surface-2" target="_blank" rel="noreferrer"
                  href={item.kind === "todo" ? item.path : `/memory?note=${encodeURIComponent(item.path!)}`}>
                  {item.kind === "todo" ? <TodoIcon width={16} height={16} className="shrink-0 text-accent" /> : <NoteIcon width={16} height={16} className="shrink-0 text-accent" />}
                  <span className="truncate">{item.title}</span>
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
      {skipped.length > 0 && (
        <details className="card p-5">
          <summary className="cursor-pointer font-medium">Left out <span className="text-muted">({skipped.length})</span></summary>
          <ul className="mt-3 grid gap-2.5">
            {skipped.map((item) => (
              <li key={item.at + item.title} className="text-sm">
                <b className="block font-medium">{item.title.replace(/^Skipped /, "")}</b>
                {item.from && <span className="text-muted">{item.from}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** One thing it learned. A correction is captured and sorted into memory like anything else you throw in. */
function Fact({ text }: { text: string }) {
  const [editing, setEditing] = useState(false);
  const [words, setWords] = useState("");
  const [state, setState] = useState<"" | "saving" | "saved">("");
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!words.trim()) return;
    setState("saving");
    try {
      await api("/captures", { method: "POST", body: { content: `Correction to what 3rdEye learned about me.\nIt thought: ${text}\nActually: ${words.trim()}`, from: "app", process: true } });
      setState("saved");
      setEditing(false);
    } catch {
      setState("");
    }
  }
  return (
    <li className="rounded-2xl bg-surface-2 px-4 py-3">
      <div className="flex items-start gap-3">
        <p className={`flex-1 leading-snug ${state === "saved" ? "text-muted line-through" : ""}`}>{text}</p>
        {state === "saved" ? <span className="shrink-0 text-sm text-done">Fixed</span> : !editing && (
          <button type="button" className="shrink-0 text-sm text-accent" onClick={() => setEditing(true)}>Not quite</button>
        )}
      </div>
      {editing && (
        <form onSubmit={send} className="mt-2.5 flex gap-2">
          <input className="field flex-1" autoFocus placeholder="How is it really?" aria-label={`Correct: ${text}`} value={words} onChange={(event) => setWords(event.target.value)} />
          <button className="btn btn-primary" disabled={state === "saving" || !words.trim()}>Save</button>
        </form>
      )}
    </li>
  );
}

function Building({ run, next, onMore }: StepProps & { run: ImportRun; onMore?: () => void }) {
  const live = run.status === "running";
  const share = run.total ? Math.min(1, run.read / run.total) : 0;
  const feed = run.feed.slice(-5).reverse();
  return (
    <>
      <StepHead title={live ? "Connecting the dots" : run.status === "done" ? "I know you a little now" : "That stopped early"}>
        {live ? run.now : run.status === "done" ? "Every dot is a note. The lines are how they belong together." : run.error || "What it read so far is kept."}
      </StepHead>
      <div className="start-map rise card">
        <LiveMap />
        <dl className="start-counts float">
          {[
            [run.notes, run.notes === 1 ? "note" : "notes"],
            [run.todos, run.todos === 1 ? "to-do" : "to-dos"],
          ].map(([value, label]) => (
            <div key={label} className="px-4 text-center">
              <dd className="num text-2xl leading-none font-medium">{value}</dd>
              <dt className="mt-1 text-xs text-muted">{label}</dt>
            </div>
          ))}
        </dl>
        <ul className="start-feed" aria-live="polite">
          {feed.map((item, i) => {
            const Icon = FEED_ICON[item.kind];
            return (
              <li key={`${item.at}${item.title}`} className="float" style={{ opacity: 1 - i * 0.18 }}>
                <Icon width={15} height={15} className="shrink-0 text-accent" />
                <span className="truncate">{item.title}</span>
              </li>
            );
          })}
        </ul>
        {live && <span className="start-bar" style={{ transform: `scaleX(${Math.max(0.03, share)})` }} />}
      </div>
      {!live && <Learned run={run} />}
      <div className="mt-6 text-center">
        {onMore && (
          <button type="button" className="btn mr-2 min-h-13 px-6" onClick={onMore}>
            Add more
          </button>
        )}
        <button type="button" className="btn btn-primary min-h-13 px-8" onClick={next}>
          {live ? "Go on, it finishes by itself" : "Next"}
        </button>
      </div>
    </>
  );
}

export function Memory({ next }: StepProps) {
  const run = useSWR<ImportRun | null>("/import");
  // Coming back to this step shows the last import and what it learned; "Add more" starts another.
  const [adding, setAdding] = useState(false);
  if (run.data === undefined && !run.error) return <Spinner className="mx-auto size-8" />;
  if (run.data && !adding) return <Building run={run.data} next={next} onMore={run.data.status === "running" ? undefined : () => setAdding(true)} />;
  return (
    <Sources
      onStarted={() => {
        setAdding(false);
        void run.mutate();
      }}
    />
  );
}
