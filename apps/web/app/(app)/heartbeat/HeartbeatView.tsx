"use client";

import type { HeartbeatRun, HeartbeatRunDetails, HeartbeatStep } from "@thirdeye/contract/live";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { Findings, usePart } from "@/components/heartbeat/Findings";
import { CheckIcon, ChevronIcon, CloseIcon, HeartIcon, PlayIcon, SearchIcon, SettingsIcon, SparkIcon, StopIcon, UndoIcon } from "@/components/icons";
import { NavIcon } from "@/components/NavIcon";
import { HeartbeatDialog } from "@/components/settings/HeartbeatDialog";
import { useToast } from "@/components/Toast";
import { Loading, LoadError, Note, Page, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { useHeartbeat, useParts } from "@/lib/heartbeat";
import { useNow, useSettings, useUrlSelection } from "@/lib/hooks";
import { useLive } from "@/lib/live";
import { dayKey, formatTime, formatWhen } from "@/lib/time";

const STEP_ICON: Partial<Record<HeartbeatStep["kind"], ReactNode>> = {
  read: <SearchIcon width={14} height={14} />,
  think: <SparkIcon width={14} height={14} />,
  found: <span className="size-2 rounded-full bg-lime" />,
  change: <CheckIcon width={14} height={14} strokeWidth={2.6} />,
  problem: <CloseIcon width={14} height={14} strokeWidth={2.6} />,
};

/** Steps of the open run, kept current by the live stream without loading everything again. */
function useRun(id: string | null) {
  const swr = useSWR<HeartbeatRunDetails>(id ? `/heartbeat/runs/${encodeURIComponent(id)}` : null);
  useLive("step", ({ step }) => {
    if (step.run_id !== id) return;
    void swr.mutate((run) => (run && !run.steps.some((s) => s.id === step.id) ? { ...run, steps: [...run.steps, step] } : run), { revalidate: false });
  });
  return swr;
}

function took(run: HeartbeatRun): string {
  if (!run.finished_at) return "";
  const seconds = Math.max(1, Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000));
  return seconds < 90 ? `${seconds} seconds` : `${Math.round(seconds / 60)} minutes`;
}

/** One line per part: who looked, and what came of it. Opens to every step. */
function Lane({ part, steps, live }: { part: string; steps: HeartbeatStep[]; live: boolean }) {
  const info = usePart()(part);
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const last = steps.at(-1);
  const ended = steps.some((step) => step.kind === "end" || step.kind === "skip");
  const problem = steps.findLast((step) => step.kind === "problem");
  const changes = steps.filter((step) => step.kind === "change").length;
  const busy = live && !ended && steps.length > 0;

  async function undo(step: HeartbeatStep) {
    try {
      await api(`/activity/${encodeURIComponent(step.activity_id!)}/undo`, { method: "POST" });
      toast({ message: "Undone." });
    } catch (error) {
      toast({ message: `Not undone. ${errorMessage(error)}`, tone: "error" });
    }
  }

  return (
    <li className="lane" data-state={busy ? "busy" : problem ? "problem" : steps.length ? "done" : "idle"}>
      <button type="button" className="flex min-h-14 w-full items-center gap-3 px-3 text-left" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!steps.length}>
        <span className="lane-icon">
          <NavIcon name={info.icon} width={18} height={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium first-letter:uppercase">{info.label}</span>
          <span className="block truncate text-sm text-muted">{problem?.title ?? last?.detail ?? last?.title ?? info.detail ?? "Waiting"}</span>
        </span>
        {changes > 0 && <span className="chip shrink-0">{changes} changed</span>}
        {busy ? <Spinner className="size-4 text-accent" /> : steps.length > 0 && <ChevronIcon width={16} height={16} className={`shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`} />}
      </button>
      {open && (
        <ol className="space-y-2 px-3 pb-3 pl-6">
          {steps.map((step) => (
            <li key={step.id} className="step" data-kind={step.kind}>
              <span className="step-dot">{STEP_ICON[step.kind]}</span>
              <div className="min-w-0 flex-1">
                <p className="text-sm">{step.title}</p>
                {step.detail && <p className="text-sm wrap-anywhere whitespace-pre-wrap text-muted">{step.detail}</p>}
              </div>
              {step.activity_id && (
                <button type="button" className="icon-btn -my-1.5 size-9" aria-label={`Undo: ${step.title}`} title="Undo" onClick={() => void undo(step)}>
                  <UndoIcon width={16} height={16} />
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/** The first sentence says it, the others explain. */
function splitSummary(text: string): [string, string] {
  const end = /[.!?](?=\s+\p{Lu})/u.exec(text);
  return end ? [text.slice(0, end.index + 1), text.slice(end.index + 1).trim()] : [text, ""];
}

function RunView({ id, onOpenTodo }: { id: string; onOpenTodo: (id: string) => void }) {
  const { data: run, error, mutate } = useRun(id);
  const { timezone } = useSettings();
  const now = useNow();
  const lanes = useMemo(() => {
    if (!run) return [];
    const ids = [...new Set([...run.parts, ...run.steps.map((step) => step.part).filter((part) => part !== "brain"), "brain"])];
    return ids.map((part) => ({ part, steps: run.steps.filter((step) => step.part === part) }));
  }, [run]);

  if (error) return <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />;
  if (!run) return <Loading rows={4} />;
  const live = run.status === "running";
  const [headline, rest] = splitSummary(run.summary);
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header>
        <p className="text-sm text-muted">
          {formatWhen(run.started_at, timezone, now)}
          {run.finished_at && `, took ${took(run)}`}
          {run.trigger === "manual" && ", started by you"}
        </p>
        <h2 className="mt-1 text-3xl leading-tight font-medium tracking-tight text-balance">
          {live ? "Looking around right now" : run.stopped ? "You stopped this one" : run.status === "failed" ? "This one didn't finish" : headline || "All quiet. Nothing new."}
        </h2>
        {!live && rest && <p className="mt-2 text-lg leading-relaxed text-muted text-pretty">{rest}</p>}
        {run.status === "failed" && !run.stopped && (
          <div className="mt-3">
            <Note title={/limit|usage|quota/i.test(run.error ?? "") ? "Your AI ran out of uses for now" : "It stopped partway"} detail={run.error}>
              {/limit|usage|quota/i.test(run.error ?? "") && <Link href="/settings#models" className="btn min-h-10">Use another AI</Link>}
            </Note>
          </div>
        )}
      </header>
      {run.findings.length > 0 && (
        <section aria-label="Found">
          <h3 className="mb-2 font-medium">Found for you</h3>
          <Findings findings={run.findings} onOpenTodo={onOpenTodo} />
        </section>
      )}
      <section aria-label="What it did">
        <h3 className="mb-2 font-medium">What it did</h3>
        <ul className="space-y-1.5">
          {lanes.map((lane) => (
            <Lane key={lane.part} {...lane} live={live} />
          ))}
        </ul>
      </section>
    </div>
  );
}

export function HeartbeatView() {
  const heart = useHeartbeat();
  const parts = useParts();
  const { timezone, data: settings } = useSettings();
  const { selected, open } = useUrlSelection("run");
  const router = useRouter();
  const now = useNow();
  const [planning, setPlanning] = useState(false);
  const [older, setOlder] = useState<HeartbeatRun[]>([]);
  const [end, setEnd] = useState(false);
  const details = useRef<HTMLDivElement>(null);

  const runs = useMemo(() => {
    const recent = heart.data?.runs ?? [];
    return [...recent, ...older.filter((run) => !recent.some((r) => r.id === run.id))];
  }, [heart.data, older]);
  // A new beat takes over the view unless an older one was opened on purpose.
  const current = selected ?? runs[0]?.id ?? null;
  useEffect(() => {
    details.current?.scrollTo(0, 0);
  }, [current]);

  const days = useMemo(() => {
    const map = new Map<string, HeartbeatRun[]>();
    for (const run of runs) {
      const key = dayKey(new Date(run.started_at), timezone);
      map.set(key, [...(map.get(key) ?? []), run]);
    }
    return [...map];
  }, [runs, timezone]);
  const dayName = (key: string) =>
    key === dayKey(now, timezone) ? "Today" : new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${key}T00:00:00Z`));

  async function more() {
    const page = await api<HeartbeatRun[]>(`/heartbeat/runs?before=${encodeURIComponent(runs.at(-1)!.id)}`).catch(() => []);
    setOlder((all) => [...all, ...page]);
    if (!page.length) setEnd(true);
  }

  const slots = settings?.["heartbeat.slots"] ?? [];
  const running = heart.running;
  return (
    <Page title="Heartbeat" aside="3rdEye looks around so you don't have to">
      {heart.error && <LoadError message={errorMessage(heart.error)} onRetry={() => void heart.mutate()} />}
      <div className="heart-page">
        <section aria-label="Heart" className="card rise flex min-h-0 flex-col items-center gap-5 overflow-y-auto p-6 text-center">
          <div className="big-heart mt-2" data-beating={running ? "" : undefined} aria-hidden="true">
            <HeartIcon strokeWidth={1.1} />
          </div>
          <div>
            <p className="text-2xl font-medium">{running ? "Beating" : settings?.["heartbeat.enabled"] === false ? "Off" : "Resting"}</p>
            <p className="mt-1 text-muted" aria-live="polite">
              {running
                ? `Started ${formatTime(new Date(running.started_at), timezone)}`
                : heart.data?.next_run
                  ? `Next look ${formatWhen(heart.data.next_run, timezone, now)}`
                  : "It only beats when you start it"}
            </p>
          </div>
          {running ? (
            <button type="button" className="btn min-h-13 px-7" disabled={heart.busy} onClick={() => void heart.stop()}>
              {heart.busy ? <Spinner /> : <StopIcon width={16} height={16} />} Stop
            </button>
          ) : (
            <button type="button" className="btn btn-primary min-h-13 px-7" disabled={heart.busy} onClick={async () => (await heart.start()) && selected && router.replace("/heartbeat")}>
              {heart.busy ? <Spinner /> : <PlayIcon width={16} height={16} />} Look now
            </button>
          )}
          <div className="mt-auto w-full text-left">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-medium">Every day</h2>
              <button type="button" className="btn btn-quiet min-h-10 px-3" onClick={() => setPlanning(true)}>
                <SettingsIcon width={17} height={17} /> Change
              </button>
            </div>
            <ul className="flex flex-wrap gap-1.5">
              {slots.map((slot) => (
                <li key={slot.time} className="chip min-h-9 px-3.5 text-sm">
                  <span className="num">{slot.time}</span>
                  {slot.off.length > 0 && <span className="text-muted">, not everything</span>}
                </li>
              ))}
              {slots.length === 0 && <li className="text-sm text-muted">No times set.</li>}
            </ul>
            {parts.data && (
              <p className="mt-3 text-sm text-muted">
                Looks at {parts.data.map((part) => (part.id.startsWith("tool:") ? part.label : part.label.toLowerCase())).join(", ").replace(/, ([^,]*)$/, " and $1")}.
              </p>
            )}
          </div>
        </section>

        <section ref={details} aria-label="This beat" className="card rise min-h-0 overflow-y-auto p-5 md:p-6" style={{ "--i": 1 } as React.CSSProperties}>
          {current ? (
            <RunView key={current} id={current} onOpenTodo={(id) => router.push(`/todos?id=${encodeURIComponent(id)}`)} />
          ) : (
            heart.data && (
              <div className="grid h-full min-h-64 place-items-center text-center text-muted">
                <p>
                  It hasn&apos;t looked around yet.
                  <br />
                  Press “Look now” to see what it finds.
                </p>
              </div>
            )
          )}
        </section>

        <nav aria-label="Earlier beats" className="card rise min-h-0 overflow-y-auto p-3" style={{ "--i": 2 } as React.CSSProperties}>
          {days.map(([key, list]) => (
            <section key={key} className="mb-3">
              <h2 className="px-3 py-1.5 text-sm font-medium text-muted">{dayName(key)}</h2>
              <ul>
                {list.map((run) => (
                  <li key={run.id}>
                    <button
                      type="button"
                      aria-current={run.id === current ? "true" : undefined}
                      onClick={() => open(run.id)}
                      className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 text-left hover:bg-surface-2 aria-[current=true]:bg-accent-soft"
                    >
                      <HeartIcon width={18} height={18} className={run.status === "running" ? "animate-pulse text-[#ff3355]" : run.status === "failed" && !run.stopped ? "text-danger" : run.findings.length ? "text-accent" : "text-muted"} fill={run.findings.length || run.status === "running" ? "currentColor" : "none"} />
                      <span className="min-w-0 flex-1">
                        <span className="num block text-sm">{formatTime(new Date(run.started_at), timezone)}</span>
                        <span className="block truncate text-sm text-muted">
                          {run.status === "running" ? "Looking around" : run.stopped ? "Stopped" : run.status === "failed" ? "Didn't finish" : run.findings.length ? `${run.findings.length} found` : "All quiet"}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {runs.length >= 20 && !end && (
            <button type="button" className="btn btn-quiet w-full" onClick={() => void more()}>
              Show earlier
            </button>
          )}
          {heart.data && runs.length === 0 && <p className="p-4 text-center text-sm text-muted">Every beat is kept here.</p>}
        </nav>
      </div>
      {planning && <HeartbeatDialog onClose={() => setPlanning(false)} />}
    </Page>
  );
}
