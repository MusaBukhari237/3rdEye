"use client";

import type { MemoryGraph } from "@thirdeye/contract";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { folderLabel, layoutAround, layoutGraph } from "@/lib/memory";

const COLORS = ["var(--cyan)", "var(--lime)", "var(--amber)", "var(--pink)", "var(--violet)"];

/** The same folder has the same colour everywhere. Folders are numbered 00, 10, 20… */
function color(group: string): string {
  const number = /^(\d)\d/.exec(group)?.[1];
  const index = number ? Number(number) : [...group].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return COLORS[index % COLORS.length]!;
}

/** Every note as a dot, lines where they mention each other. Hover lights up what belongs together. */
export function MemoryMap({ graph, current, onOpen, legend = true }: { graph: MemoryGraph; current?: string; onOpen: (path: string) => void; legend?: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [hover, setHover] = useState<string | null>(null);

  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const nodes = useMemo(() => (!size?.width ? [] : current ? layoutAround(graph, current, size.width, size.height) : layoutGraph(graph, size.width, size.height)), [graph, size, current]);
  const at = useMemo(() => new Map(nodes.map((n) => [n.path, n])), [nodes]);
  const groups = useMemo(() => [...new Set(nodes.map((n) => n.group))].sort(), [nodes]);

  const lit = hover ?? current ?? null;
  const near = useMemo(() => {
    if (!lit) return null;
    return new Set([lit, ...graph.edges.flatMap(([a, b]) => (a === lit ? [b] : b === lit ? [a] : []))]);
  }, [graph.edges, lit]);
  // With many notes only the well-connected ones keep their name until you point at them.
  const crowded = nodes.length > 45;

  return (
    <div ref={frame} className="relative size-full min-h-64 overflow-hidden">
      {size && (
        <svg width={size.width} height={size.height} className="absolute inset-0" aria-hidden="true">
          {graph.edges.map(([a, b]) => {
            const from = at.get(a);
            const to = at.get(b);
            if (!from || !to) return null;
            const on = !lit || a === lit || b === lit;
            const bend = { x: (from.x + to.x) / 2 + (to.y - from.y) * 0.09, y: (from.y + to.y) / 2 - (to.x - from.x) * 0.09 };
            return (
              <path
                key={`${a}|${b}`}
                d={`M${from.x},${from.y} Q${bend.x},${bend.y} ${to.x},${to.y}`}
                fill="none"
                stroke={lit && on ? color(at.get(lit)!.group) : "currentColor"}
                strokeWidth={lit && on ? 2.2 : 1.3}
                opacity={on ? (lit ? 0.95 : 0.3) : 0.08}
                className="transition-opacity duration-300"
              />
            );
          })}
        </svg>
      )}
      {nodes.map((node) => {
        const dot = current ? (node.path === current ? 34 : 22) : 14 + Math.min(node.links, 7) * 5;
        const on = !near || near.has(node.path);
        const named = !crowded || node.links > 3 || (near?.has(node.path) ?? false);
        return (
          <button
            key={node.path}
            type="button"
            onClick={() => onOpen(node.path)}
            onPointerEnter={() => setHover(node.path)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(node.path)}
            onBlur={() => setHover(null)}
            aria-label={`${node.title}, ${node.links} links`}
            className="absolute grid size-11 -translate-1/2 place-items-center rounded-full transition-opacity duration-300"
            style={{ left: node.x, top: node.y, opacity: on ? 1 : 0.25, zIndex: lit === node.path ? 2 : 1 }}
          >
            <span
              className="rounded-full transition-transform duration-300"
              style={{
                width: dot,
                height: dot,
                background: `radial-gradient(circle at 32% 28%, color-mix(in srgb, ${color(node.group)} 55%, white), ${color(node.group)} 62%)`,
                boxShadow: `0 0 ${dot}px color-mix(in srgb, ${color(node.group)} 55%, transparent)`,
                transform: lit === node.path ? "scale(1.3)" : undefined,
              }}
            />
            {named && (
              <span className="pointer-events-none absolute top-full max-w-36 truncate text-[0.8125rem] font-medium" style={{ marginTop: Math.max(-4, dot / 2 - 18) }}>
                {node.title}
              </span>
            )}
          </button>
        );
      })}
      {legend && (
        <ul className="pointer-events-none absolute bottom-0 left-0 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {groups.map((group) => (
            <li key={group} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ background: color(group) }} />
              {group ? folderLabel(group) : "Loose notes"}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
