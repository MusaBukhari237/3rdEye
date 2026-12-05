"use client";

import type { MemoryGraph } from "@thirdeye/contract";
import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { MinusIcon, PlusIcon } from "@/components/icons";
import { KEYS } from "@/lib/hooks";
import { knowledgeOnly } from "@/lib/memory";
import { useLive } from "@/lib/live";
import { LoadError } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { makeMap, stepMap, type ForceMap, type Point } from "./force";

type Camera = { x: number; y: number; zoom: number };
const DEFAULT: Camera = { x: 0, y: 0, zoom: 1 };

export function LiveMap({ graph, query = "", matches, current, onOpen }: {
  graph?: MemoryGraph;
  query?: string;
  matches?: ReadonlySet<string>;
  current?: string | null;
  onOpen?: (path: string) => void;
}) {
  const remote = useSWR<MemoryGraph>(graph ? null : KEYS.memoryGraph);
  useLive("changed", ({ what }) => { if (!graph && what === "memory") void remote.mutate(); });
  const source = graph ?? remote.data;
  const notes = useMemo(() => source ? knowledgeOnly(source) : undefined, [source]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const engine = useRef<ForceMap | undefined>(undefined);
  const redraw = useRef<() => void>(() => {});
  const camera = useRef<Camera>(DEFAULT);
  const position = useRef({ width: 1, height: 1 });
  const drag = useRef<{ x: number; y: number; travelled: boolean } | null>(null);
  const hover = useRef<string | null>(null);
  const [focus, setFocus] = useState(0);
  const filter = useRef({ query, matches, current });
  filter.current = { query: query.trim().toLowerCase(), matches, current };

  useEffect(() => {
    if (!notes || !frame.current || !canvas.current) return;
    const wrapper = frame.current;
    const element = canvas.current;
    const ctx = element.getContext("2d");
    if (!ctx) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let request = 0;
    let iteration = 0;
    let dark = true;
    let family = "sans-serif";
    let colors = { ink: "#fff", line: "#fff", shade: "#151927" };
    const labelWidths = new Map<string, number>();
    function resize() {
      if (!ctx) return;
      const { width, height } = wrapper.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      const previous = position.current;
      const resized = previous.width !== width || previous.height !== height;
      if (resized) {
        engine.current?.points.forEach((point) => { point.x *= width / previous.width; point.y *= height / previous.height; });
        position.current = { width, height };
      }
      const dpi = Math.min(devicePixelRatio, 2);
      element.width = Math.round(width * dpi);
      element.height = Math.round(height * dpi);
      ctx.setTransform(dpi, 0, 0, dpi, 0, 0);
      readTheme();
      iteration = 0;
      schedule();
    }
    function readTheme() {
      const style = getComputedStyle(wrapper);
      family = style.fontFamily;
      dark = document.documentElement.dataset.theme !== "light";
      colors = { ink: style.getPropertyValue("--fg").trim(), line: style.getPropertyValue("--muted").trim(), shade: style.getPropertyValue("--solid").trim() };
      schedule();
    }
    function schedule() { if (!request) request = requestAnimationFrame(draw); }
    function draw(now: number) {
      request = 0;
      const map = engine.current;
      if (!map || !ctx) return;
      const { width, height } = position.current;
      const active = hover.current ?? filter.current.current;
      const nearby = active ? map.neighbours.get(active) : undefined;
      const needle = filter.current.query;
      const cameraNow = camera.current;
      if (iteration < 160) {
        const steps = reduced ? 160 : 2;
        for (let step = 0; step < steps && iteration < 160; step++, iteration++) stepMap(map, width, height, Math.max(.18, 1 - iteration / 175));
      }
      ctx.clearRect(0, 0, width, height);
      const x = (point: Point) => point.x * cameraNow.zoom + cameraNow.x;
      const y = (point: Point) => point.y * cameraNow.zoom + cameraNow.y;
      const found = (point: Point) => !needle || point.title.toLowerCase().includes(needle) || point.path.toLowerCase().includes(needle) || filter.current.matches?.has(point.path);
      for (const selected of [false, true]) {
        ctx.beginPath();
        for (const [a, b] of map.edges) {
          if ((!!active && (a.path === active || b.path === active)) !== selected) continue;
          // A slight bow, always to the same side, so crossing lines can be told apart.
          const ax = x(a);
          const ay = y(a);
          const bx = x(b);
          const by = y(b);
          ctx.moveTo(ax, ay);
          ctx.quadraticCurveTo((ax + bx) / 2 + (by - ay) * .1, (ay + by) / 2 - (bx - ax) * .1, bx, by);
        }
        ctx.strokeStyle = colors.line;
        ctx.globalAlpha = selected ? .85 : active || needle ? .12 : .38;
        ctx.lineWidth = selected ? 2 : 1.25;
        ctx.stroke();
      }
      let pulsing = false;
      for (const point of map.points) {
        const px = x(point);
        const py = y(point);
        if (px < -40 || py < -40 || px > width + 40 || py > height + 40) continue;
        const radius = point.radius * Math.min(1.8, Math.sqrt(cameraNow.zoom));
        const selected = point.path === active;
        const near = selected || !!nearby?.has(point.path);
        const color = "hsl(" + point.hue + " 92% " + (dark ? "66%" : "54%") + ")";
        const shown = selected || found(point) && (!active || near);
        // A soft halo, then a small glass marble lit from the top left.
        const halo = ctx.createRadialGradient(px, py, radius * .6, px, py, radius * 2.9);
        halo.addColorStop(0, "hsl(" + point.hue + " 95% 60% / " + (dark ? .42 : .28) + ")");
        halo.addColorStop(1, "hsl(" + point.hue + " 95% 60% / 0)");
        ctx.globalAlpha = shown ? 1 : .18;
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(px, py, radius * 2.9, 0, Math.PI * 2);
        ctx.fill();
        const marble = ctx.createRadialGradient(px - radius * .35, py - radius * .4, radius * .08, px, py, radius);
        marble.addColorStop(0, "hsl(" + point.hue + " 100% 90%)");
        marble.addColorStop(.38, color);
        marble.addColorStop(1, "hsl(" + point.hue + " 88% " + (dark ? "46%" : "42%") + ")");
        ctx.fillStyle = marble;
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
        const age = now - point.born;
        const pulse = !reduced && age < 1100;
        if (selected || pulse) {
          ctx.beginPath();
          ctx.strokeStyle = color;
          ctx.globalAlpha = selected ? .9 : Math.max(0, 1 - age / 1100);
          ctx.arc(px, py, radius + (selected ? 4 : 5 + age / 55), 0, Math.PI * 2);
          ctx.stroke();
          pulsing ||= pulse;
        }
      }
      ctx.font = "500 " + Math.max(12, Math.min(19, 13 * Math.sqrt(cameraNow.zoom))) + "px " + family;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const rectangles: [number, number, number, number][] = [];
      const labels = map.points.filter((point) => found(point) && (!active || point.path === active || nearby?.has(point.path)));
      labels.sort((a, b) => Number(b.path === active) - Number(a.path === active) || b.links - a.links);
      ctx.globalAlpha = 1;
      for (const point of labels) {
        const text = point.title.length > 45 ? point.title.slice(0, 42) + "…" : point.title;
        const key = ctx.font + text;
        const measured = labelWidths.get(key) ?? ctx.measureText(text).width + 10;
        if (labelWidths.size > 5000) labelWidths.clear();
        labelWidths.set(key, measured);
        const left = x(point) - measured / 2;
        const top = y(point) + point.radius * Math.min(1.8, Math.sqrt(cameraNow.zoom)) + 6;
        if (left < 1 || top < 0 || left + measured > width || top + 20 > height || rectangles.some(([l, t, r, b]) => left < r && left + measured > l && top < b && top + 20 > t)) continue;
        rectangles.push([left - 3, top - 2, left + measured + 3, top + 22]);
        // An outline in the page's colour instead of a box, so lines behind the words don't disturb.
        ctx.lineWidth = 4;
        ctx.lineJoin = "round";
        ctx.strokeStyle = colors.shade;
        ctx.globalAlpha = .75;
        ctx.strokeText(text, left + 5, top + 10);
        ctx.globalAlpha = 1;
        ctx.fillStyle = colors.ink;
        ctx.fillText(text, left + 5, top + 10);
      }
      if (iteration < 160 || pulsing) schedule();
    }
    resize();
    const { width, height } = position.current;
    engine.current = makeMap(notes, width, height, engine.current);
    redraw.current = schedule;
    const observer = new ResizeObserver(resize);
    observer.observe(wrapper);
    const theme = new MutationObserver(readTheme);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { observer.disconnect(); theme.disconnect(); cancelAnimationFrame(request); redraw.current = () => {}; };
  }, [notes]);

  useEffect(() => {
    const point = engine.current?.points.find((item) => item.path === current || !!current && item.path.startsWith(current + "/"));
    if (point) {
      const zoom = Math.max(1.2, camera.current.zoom);
      camera.current = { zoom, x: position.current.width / 2 - point.x * zoom, y: position.current.height / 2 - point.y * zoom };
    }
    redraw.current();
  }, [current]);
  useEffect(() => { redraw.current(); }, [query, matches]);

  function zoom(amount: number, x = position.current.width / 2, y = position.current.height / 2) {
    const previous = camera.current;
    const zoom = Math.max(.45, Math.min(4, previous.zoom * amount));
    const scale = zoom / previous.zoom;
    camera.current = { zoom, x: x - (x - previous.x) * scale, y: y - (y - previous.y) * scale };
    redraw.current();
  }

  function pick(px: number, py: number) {
    const view = camera.current;
    let result: Point | undefined;
    let nearest = Infinity;
    for (const point of engine.current?.points ?? []) {
      const distance = Math.hypot(point.x * view.zoom + view.x - px, point.y * view.zoom + view.y - py);
      if (distance < nearest && distance <= Math.max(12, point.radius * Math.sqrt(view.zoom))) { result = point; nearest = distance; }
    }
    return result;
  }

  const keyboard = notes?.nodes.filter((node) => !query || (node.title + " " + node.path).toLowerCase().includes(query.trim().toLowerCase()) || matches?.has(node.path)) ?? [];
  return <div className="memory-map" ref={frame}>
    {remote.error && <div className="memory-map-message"><LoadError message={errorMessage(remote.error)} onRetry={() => void remote.mutate()} /></div>}
    {!remote.error && !notes && <div className="memory-map-message" role="status">Loading your map…</div>}
    {notes && !notes.nodes.length && <div className="memory-map-message">Your notes will appear here as you add them.</div>}
    <canvas ref={canvas} tabIndex={0} aria-label="Map of notes. Use arrow keys to pick a note, Enter to open, plus and minus to zoom." className="memory-canvas"
      onKeyDown={(event) => {
        if (event.key === "+" || event.key === "=") zoom(1.25);
        else if (event.key === "-") zoom(.8);
        else if (event.key === "Enter") { const path = keyboard[focus]?.path; if (path) onOpen?.(path); }
        else if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key) && keyboard.length) {
          const next = (focus + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : -1) + keyboard.length) % keyboard.length;
          setFocus(next);
          hover.current = keyboard[next]?.path ?? null;
          redraw.current();
        } else return;
        event.preventDefault();
      }}
      onFocus={() => { hover.current = keyboard[focus]?.path ?? null; redraw.current(); }}
      onBlur={() => { hover.current = null; redraw.current(); }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        drag.current = { x: event.clientX, y: event.clientY, travelled: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const state = drag.current;
        const rect = event.currentTarget.getBoundingClientRect();
        if (state) {
          const dx = event.clientX - state.x;
          const dy = event.clientY - state.y;
          if (!state.travelled && Math.hypot(dx, dy) < 5) return;
          state.travelled = true;
          state.x = event.clientX;
          state.y = event.clientY;
          camera.current = { ...camera.current, x: camera.current.x + dx, y: camera.current.y + dy };
        } else {
          hover.current = pick(event.clientX - rect.left, event.clientY - rect.top)?.path ?? null;
          event.currentTarget.style.cursor = hover.current ? "pointer" : "grab";
        }
        redraw.current();
      }}
      onPointerUp={(event) => {
        const state = drag.current;
        drag.current = null;
        const rect = event.currentTarget.getBoundingClientRect();
        const path = state && !state.travelled ? pick(event.clientX - rect.left, event.clientY - rect.top)?.path : undefined;
        if (path) onOpen?.(path);
      }}
      onPointerCancel={() => { drag.current = null; }}
      onPointerLeave={() => { if (!drag.current) { hover.current = null; redraw.current(); } }}
      onWheel={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        zoom(event.deltaY < 0 ? 1.12 : .89, event.clientX - rect.left, event.clientY - rect.top);
      }}
    />
    <span className="sr-only" aria-live="polite">{keyboard[focus]?.title ?? ""}</span>
    {!!notes?.nodes.length && <div className="memory-map-tools">
      <button className="icon-btn" type="button" aria-label="Zoom out" onClick={() => zoom(.8)}><MinusIcon width={18} height={18} /></button>
      <button className="icon-btn" type="button" aria-label="Zoom in" onClick={() => zoom(1.25)}><PlusIcon width={18} height={18} /></button>
      <button className="btn btn-quiet" type="button" onClick={() => { camera.current = DEFAULT; redraw.current(); }}>Fit</button>
    </div>}
  </div>;
}

export default LiveMap;

