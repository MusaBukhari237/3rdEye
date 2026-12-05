"use client";

import type { MemoryGraph, Todo } from "@thirdeye/contract";
import type { AgentsState } from "@thirdeye/contract/agents";
import type { InstalledTool } from "@thirdeye/contract/tools";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { thumbOf } from "@/lib/cover";
import { KEYS, useNow, useSettings } from "@/lib/hooks";
import { byUrgency } from "@/lib/stats";
import { Eye } from "../Eye";
import { HeartIcon } from "../icons";
import { LiveMap } from "../memory/LiveMap";
import { NavIcon } from "../NavIcon";
import { Thumb, tintOf } from "../Thumb";

/** The whole show. Long enough to feel made for you, short enough not to wait. */
const LENGTH_MS = 6_800;
const FIRST_LINE_MS = 700;

/** The last screen: the dashboard puts itself together from what is really there. */
export function Build({ onDone }: { onDone: () => void }) {
  const { data: settings, timezone } = useSettings();
  const todos = useSWR<Todo[]>(KEYS.todos);
  const graph = useSWR<MemoryGraph>(KEYS.memoryGraph);
  const tools = useSWR<InstalledTool[]>("/tools", { shouldRetryOnError: false });
  const agents = useSWR<AgentsState>("/agents");
  const now = useNow();
  const [line, setLine] = useState(0);
  const [leaving, setLeaving] = useState(false);

  const queue = useMemo(() => byUrgency(todos.data ?? [], now, timezone), [todos.data, now, timezone]);
  const name = settings?.["owner.name"]?.split(" ")[0];
  const open = (todos.data ?? []).filter((todo) => todo.status === "open").length;
  const notes = graph.data?.nodes.length ?? 0;
  const added = tools.data?.length ?? 0;
  const ready = agents.data?.connections.filter((connection) => connection.status === "ready").map((connection) => connection.label) ?? [];

  const lines = [
    name ? `This is yours, ${name}` : "This is yours",
    ready.length ? `Thinking with ${ready.slice(0, 2).join(" and ")}` : "Ready for your AI whenever you are",
    notes > 1 ? `${notes} things I know about you` : "Ready to learn about you",
    open ? `${open} ${open === 1 ? "thing" : "things"} to keep an eye on` : "Nothing to worry about yet",
    added ? `${added} ${added === 1 ? "tool" : "tools"} to help` : "Room for tools",
    "Eyes open",
  ];
  const count = lines.length;

  useEffect(() => {
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const length = reduced ? 1_200 : LENGTH_MS;
    const timers = Array.from({ length: count }, (_, i) => setTimeout(() => setLine(i), FIRST_LINE_MS + (i * (length - 1_500)) / (count - 1)));
    timers.push(setTimeout(() => setLeaving(true), length - 450), setTimeout(onDone, length));
    return () => timers.forEach(clearTimeout);
    // Runs once: the data may still arrive while it plays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const card = (i: number) => ({ "--n": i }) as CSSProperties;
  const first = queue[0];
  const shown = first ? thumbOf(first) : ({ kind: "art", name: "idea" } as const);
  return (
    <div className="build" data-leaving={leaving ? "" : undefined} role="status" aria-label="Building your 3rdEye">
      <div className="build-board" aria-hidden="true">
        <div className="pic build-card build-focus" style={{ ...card(0), "--a": tintOf(shown) } as CSSProperties}>
          <Thumb thumb={shown} clear="bottom" />
          <p className="mt-auto p-6 text-2xl leading-tight font-medium text-balance">{first?.title ?? "Your first to-do goes here"}</p>
        </div>
        <div className="card build-card build-map" style={card(1)}>
          <LiveMap />
        </div>
        <div className="card build-card build-heart" style={card(2)}>
          <HeartIcon className="size-12 animate-[heartbeat_1.15s_infinite] text-[#ff3355]" fill="currentColor" />
        </div>
        <div className="build-row">
          {(queue.length > 1 ? queue.slice(1, 5) : []).map((todo, i) => {
            const thumb = thumbOf(todo);
            return (
              <div key={todo.id} className="pic build-card" style={{ ...card(3 + i), "--a": tintOf(thumb) } as CSSProperties}>
                <Thumb thumb={thumb} clear="bottom" />
                <p className="mt-auto line-clamp-2 p-3.5 text-sm leading-snug font-medium">{todo.title}</p>
              </div>
            );
          })}
          {tools.data?.slice(0, 3).map((tool, i) => (
            <div key={tool.id} className="pic build-card items-center justify-center gap-2" style={{ ...card(6 + i), "--a": tool.manifest.tint } as CSSProperties}>
              <NavIcon name={tool.manifest.icon} width={30} height={30} />
              <p className="text-sm font-medium">{tool.manifest.name}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="build-voice float">
        <Eye className="size-14" pulse />
        <p key={line} className="animate-[rise_0.5s_var(--ease)] text-2xl font-medium md:text-3xl">
          {lines[line]}
        </p>
      </div>
    </div>
  );
}
