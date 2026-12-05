"use client";

import type { InstalledTool } from "@thirdeye/contract/tools";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { SplitBar } from "@/components/charts";
import { Findings } from "@/components/heartbeat/Findings";
import { HeartIcon } from "@/components/icons";
import { Thumb } from "@/components/Thumb";
import { DayCard, DayStrip, Panel, Routines, Week } from "@/components/today/Cards";
import { Focus } from "@/components/today/Focus";
import { SelectedTodo } from "@/components/todos/SelectedTodo";
import { ToolWidget } from "@/components/tools/ToolWidget";
import { Loading, LoadError, Page, Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { needsOwner, useCaptures } from "@/lib/captures";
import { useVisible } from "@/lib/chat";
import { thumbOf } from "@/lib/cover";
import { newFindings, useHeartbeat } from "@/lib/heartbeat";
import { useNow, useSettings, useTodos, useUrlSelection } from "@/lib/hooks";
import { byProject, byUrgency, dayProgress, routines } from "@/lib/stats";
import { formatWhen, wallTime } from "@/lib/time";

const greeting = (hour: number) => (hour < 5 ? "Still up" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

function Found({ onOpen }: { onOpen: (id: string) => void }) {
  const { data, error, mutate, running, last, busy, start } = useHeartbeat();
  const { timezone } = useSettings();
  const now = useNow();
  const findings = newFindings(data?.runs).slice(0, 12);
  return (
    <Panel
      index={2}
      className="today-found"
      title={
        <Link href="/heartbeat" className="flex items-center gap-2.5 hover:underline hover:underline-offset-4">
          <HeartIcon width={21} height={21} className={running ? "animate-[heartbeat_1.15s_infinite] text-[#ff3355]" : "text-accent"} fill={running ? "currentColor" : "none"} /> Found for you
        </Link>
      }
      aside={
        <button type="button" className="btn min-h-10 px-4" disabled={!!running || busy} onClick={() => void start()}>
          {running || busy ? <Spinner /> : null}
          {running ? "Looking" : "Look now"}
        </button>
      }
    >
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {last?.status === "failed" && !last.stopped && !running && (
        <Link href={`/heartbeat?run=${last.id}`} className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 py-2.5 text-sm text-muted transition-colors hover:text-fg">
          The last look stopped partway. <span className="shrink-0 font-medium text-accent">See why</span>
        </Link>
      )}
      {findings.length > 0 ? (
        <div className="fade-end -mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <Findings findings={findings} onOpenTodo={onOpen} />
        </div>
      ) : (
        data && (
          <div className="grid min-h-40 flex-1 place-items-center text-center">
            <div>
              <HeartIcon width={54} height={54} strokeWidth={1.1} className={`mx-auto mb-3 ${running ? "animate-[heartbeat_1.15s_infinite] text-[#ff3355]" : "text-muted/60"}`} fill={running ? "currentColor" : "none"} />
              <p className="font-medium">{running ? "Looking around" : last ? "All clear" : "It hasn't looked around yet"}</p>
              <p className="mt-0.5 text-sm text-muted">{running ? "Your to-dos, notes and tools" : last ? "Nothing new needs you." : "Twice a day it checks what you might miss."}</p>
            </div>
          </div>
        )
      )}
      {last?.finished_at && last.status === "done" && (
        <p className="mt-3 line-clamp-2 shrink-0 text-sm text-muted" title={last.summary}>
          {formatWhen(last.finished_at, timezone, now)}. {last.summary}
        </p>
      )}
    </Panel>
  );
}

const WIDGET: Record<string, string> = {
  small: "@6xl:col-span-3",
  wide: "@3xl:col-span-2 @6xl:col-span-6",
  tall: "@6xl:col-span-3 @6xl:row-span-2",
  big: "@3xl:col-span-2 @6xl:col-span-6 @6xl:row-span-2",
};

interface WidgetPlace {
  id: string;
  hidden?: boolean;
}

/** Cards that tools put on Today. Hidden ones are a setting, so every device agrees. */
function ToolCards({ tools, layout }: { tools: InstalledTool[]; layout: WidgetPlace[] }) {
  const hidden = new Set(layout.filter((place) => place.hidden).map((place) => place.id));
  return tools.flatMap((tool) =>
    (tool.manifest.widgets ?? [])
      .filter((widget) => !hidden.has(`${tool.id}/${widget.id}`))
      .map((widget) => (
        <section key={`${tool.id}/${widget.id}`} aria-label={widget.title} className={`card rise min-h-60 overflow-hidden ${WIDGET[widget.size]}`}>
          <ToolWidget tool={tool} widget={widget} />
        </section>
      )),
  );
}

/** Under the greeting: the date, then one line at a time from tools and captures that have something to say. */
function TitleLine({ date, tools }: { date: string; tools: InstalledTool[] }) {
  const captures = useCaptures();
  const asking = captures.data?.filter(needsOwner).length ?? 0;
  const lines = useMemo(
    () => [
      { text: date, href: "" },
      ...(asking ? [{ text: `${asking} ${asking === 1 ? "capture needs" : "captures need"} you`, href: "/capture" }] : []),
      ...tools.filter((tool) => tool.status_line).map((tool) => ({ text: tool.status_line, href: `/tool/${tool.id}` })),
    ],
    [date, asking, tools],
  );
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (lines.length < 2) return;
    const timer = setInterval(() => setAt((i) => i + 1), 6_000);
    return () => clearInterval(timer);
  }, [lines.length]);
  const line = lines[at % lines.length]!;
  return (
    <span key={line.text} className="block animate-[fade_0.5s] truncate">
      {line.href ? (
        <Link href={line.href} className="hover:text-fg hover:underline">
          {line.text}
        </Link>
      ) : (
        line.text
      )}
    </span>
  );
}

export function TodayView() {
  const todos = useTodos();
  const { timezone, data: settings } = useSettings();
  const name = String(settings?.["owner.name"] ?? "").split(" ")[0];
  const { selected, open, close } = useUrlSelection("id");
  const router = useRouter();
  const now = useNow();
  const list = todos.data;
  const installed = useSWR<InstalledTool[]>("/tools", { shouldRetryOnError: false });
  const tools = useMemo(() => (installed.data ?? []).filter((tool) => tool.enabled), [installed.data]);

  const view = useMemo(() => {
    if (!list) return null;
    return {
      queue: byUrgency(list, now, timezone).filter((t) => !t.repeat),
      progress: dayProgress(list, now, timezone),
      routines: routines(list, now, timezone),
      laterRoutines: list.filter((t) => t.repeat && t.status === "open").length,
      projects: byProject(list).slice(0, 4),
    };
  }, [list, now, timezone]);

  const visible = useMemo(() => (view?.queue ?? []).slice(0, 12).map((t) => ({ kind: "todo" as const, id: t.id, title: t.title })), [view]);
  useVisible("today", "Today, most urgent first", visible);

  // The date is only drawn once data has arrived, so the prerendered page never shows a stale one.
  const date = list ? new Intl.DateTimeFormat("en-GB", { timeZone: timezone, weekday: "long", day: "numeric", month: "long" }).format(now) : null;

  return (
    <Page
      title={
        list ? (
          <>
            {greeting(wallTime(now, timezone).hour)}
            {name && <span className="max-sm:hidden">, {name}</span>}
          </>
        ) : (
          "Today"
        )
      }
      aside={date && <TitleLine date={date} tools={tools} />}
    >
      {todos.error && <LoadError message={errorMessage(todos.error)} onRetry={() => void todos.mutate()} />}
      {!view && !todos.error && <Loading rows={5} />}

      {view && (
        <div className="@container">
          <div className="today-grid">
            <Focus queue={view.queue} timezone={timezone} now={now} onOpen={open} />
            <DayCard progress={view.progress} />
            <Found onOpen={open} />
            <Routines list={view.routines} later={view.laterRoutines} timezone={timezone} now={now} onOpen={open} />
            <DayStrip todos={list!} timezone={timezone} now={now} onOpen={open} />
            <Week todos={list!} timezone={timezone} now={now} onOpen={open} />
          </div>

          <div className="mt-3 grid gap-3 @3xl:mt-4 @3xl:grid-cols-2 @3xl:gap-4 @6xl:grid-cols-12">
            <ToolCards tools={tools} layout={(settings?.["today.layout"] as WidgetPlace[] | undefined) ?? []} />
            {view.projects.map((item, i) => {
              const first = view.queue.find((t) => t.project === item.project);
              const total = item.open + item.done;
              return (
                <button
                  key={item.project}
                  type="button"
                  onClick={() => router.push(`/todos?project=${encodeURIComponent(item.project)}`)}
                  className="card rise flex items-center gap-4 p-4 text-left transition-transform duration-300 hover:-translate-y-1 @6xl:col-span-3"
                  style={{ "--i": 6 + i } as CSSProperties}
                >
                  {first && (
                    <span className="relative isolate size-16 shrink-0 overflow-hidden rounded-2xl">
                      <Thumb thumb={thumbOf(first)} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.project}</span>
                    <span className="mb-2 block text-sm text-muted">{item.open} open</span>
                    <SplitBar
                      label={`${item.done} of ${total} done`}
                      parts={[
                        { value: item.done, color: "var(--lime)" },
                        { value: item.open, color: "var(--surface-2)" },
                      ]}
                    />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <SelectedTodo id={selected} todos={todos.data} validating={todos.isValidating} onClose={close} />
    </Page>
  );
}
