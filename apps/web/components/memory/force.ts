import type { MemoryGraph } from "@thirdeye/contract";

export interface Point {
  path: string;
  title: string;
  links: number;
  radius: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hue: number;
  born: number;
}
export interface ForceMap {
  points: Point[];
  edges: [Point, Point][];
  neighbours: Map<string, Set<string>>;
}

/** One per top folder: blue, pink, amber, cyan, violet, coral, mint. */
const HUES = [222, 328, 38, 190, 264, 8, 165];

const hash = (value: string) => [...value].reduce((sum, char) => (Math.imul(sum, 31) + char.charCodeAt(0)) >>> 0, 137);

export function makeMap(graph: MemoryGraph, width: number, height: number, previous?: ForceMap): ForceMap {
  const prior = new Map(previous?.points.map((point) => [point.path, point]));
  const born = previous ? performance.now() : -Infinity;
  const folders = [...new Set(graph.nodes.map((node) => node.path.split("/")[0] ?? ""))].sort();
  const points = graph.nodes.map((node) => {
    const old = prior.get(node.path);
    return {
      ...node,
      x: old?.x ?? (0.1 + (hash(node.path) % 999) / 1249) * width,
      y: old?.y ?? (0.1 + (hash(node.path.split("").reverse().join("")) % 991) / 1239) * height,
      vx: 0, vy: 0,
      radius: 6 + Math.min(16, Math.sqrt(node.links) * 3.6),
      hue: HUES[folders.indexOf(node.path.split("/")[0] ?? "") % HUES.length]!,
      born: old?.born ?? born,
    };
  });
  const byPath = new Map(points.map((point) => [point.path, point]));
  const neighbours = new Map<string, Set<string>>();
  const edges: [Point, Point][] = [];
  for (const [from, to] of graph.edges) {
    const a = byPath.get(from);
    const b = byPath.get(to);
    if (!a || !b || a === b) continue;
    edges.push([a, b]);
    const aLinks = neighbours.get(from) ?? new Set<string>();
    const bLinks = neighbours.get(to) ?? new Set<string>();
    aLinks.add(to);
    bLinks.add(from);
    neighbours.set(from, aLinks);
    neighbours.set(to, bLinks);
  }
  return { points, edges, neighbours };
}

/** Up to this many notes, every pair pushes apart. Beyond it only neighbours do. */
const ALL_PAIRS = 320;

/**
 * One step towards a calm layout. Notes push apart, links pull together, folders keep loosely to their own area,
 * and the whole thing is stretched to use all the space there is.
 */
export function stepMap(map: ForceMap, width: number, height: number, heat: number) {
  const { points, edges } = map;
  if (!points.length) return;
  const room = Math.sqrt((width * height) / points.length);
  const push = (a: Point, b: Point, reach: number) => {
    const dx = a.x - b.x || 0.01;
    const dy = a.y - b.y || 0.01;
    const distance = Math.max(1, Math.hypot(dx, dy));
    if (distance > reach) return;
    const force = (((room * room) / distance) * 0.02 * heat) / distance;
    a.vx += dx * force;
    a.vy += dy * force;
    b.vx -= dx * force;
    b.vy -= dy * force;
  };
  if (points.length <= ALL_PAIRS) {
    for (let i = 0; i < points.length; i++) for (let j = 0; j < i; j++) push(points[i]!, points[j]!, Infinity);
  } else {
    const cell = room * 2;
    const columns = Math.ceil(width / cell) + 3;
    const grid = new Map<number, Point[]>();
    for (const point of points) {
      const column = Math.floor(point.x / cell);
      const row = Math.floor(point.y / cell);
      for (let y = row - 1; y <= row + 1; y++) for (let x = column - 1; x <= column + 1; x++) for (const other of grid.get(y * columns + x) ?? []) push(point, other, cell);
      const key = row * columns + column;
      const group = grid.get(key);
      if (group) group.push(point);
      else grid.set(key, [point]);
    }
  }
  for (const [a, b] of edges) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const force = ((distance - room * 0.9) * 0.035 * heat) / distance;
    a.vx += dx * force;
    a.vy += dy * force;
    b.vx -= dx * force;
    b.vy -= dy * force;
  }
  const middle = new Map<number, { x: number; y: number; n: number }>();
  for (const point of points) {
    const group = middle.get(point.hue) ?? { x: 0, y: 0, n: 0 };
    group.x += point.x;
    group.y += point.y;
    group.n++;
    middle.set(point.hue, group);
  }
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const point of points) {
    const group = middle.get(point.hue)!;
    point.vx += (group.x / group.n - point.x) * 0.006 * heat;
    point.vy += (group.y / group.n - point.y) * 0.006 * heat;
    const limit = room * 0.5;
    point.x += Math.max(-limit, Math.min(limit, point.vx));
    point.y += Math.max(-limit, Math.min(limit, point.vy));
    point.vx *= 0.6;
    point.vy *= 0.6;
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
    top = Math.min(top, point.y);
    bottom = Math.max(bottom, point.y);
  }
  // Ease towards filling the space. Labels hang below, so the bottom keeps more room.
  const padX = Math.min(110, width * 0.12);
  const padTop = Math.min(70, height * 0.14);
  const padBottom = Math.min(80, height * 0.16);
  const ease = heat < 0.4 ? 0.35 : 0.12;
  for (const point of points) {
    const x = right - left < 1 ? width / 2 : padX + ((point.x - left) / (right - left)) * (width - 2 * padX);
    const y = bottom - top < 1 ? height / 2 : padTop + ((point.y - top) / (bottom - top)) * (height - padTop - padBottom);
    point.x += (x - point.x) * ease;
    point.y += (y - point.y) * ease;
  }
}
