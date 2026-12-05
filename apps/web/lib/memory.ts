// Memory page logic: the folder tree, splitting notes into blocks, and laying out the map. All pure.
import type { MemoryGraph, MemoryNode } from "@thirdeye/contract";

export interface TreeNode extends MemoryNode {
  children: TreeNode[];
}

export function buildTree(nodes: MemoryNode[]): TreeNode[] {
  const all = new Map<string, TreeNode>(nodes.map((n) => [n.path, { ...n, children: [] }]));
  const roots: TreeNode[] = [];
  for (const node of all.values()) {
    const parent = all.get(node.path.split("/").slice(0, -1).join("/"));
    (parent ? parent.children : roots).push(node);
  }
  const sort = (list: TreeNode[]) => {
    list.sort((a, b) => Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name, undefined, { numeric: true }));
    list.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}

/** "20-brain" → "Brain": the number only sets the order in Obsidian. */
export const folderLabel = (name: string) => {
  const plain = name.replace(/^\d+[-_ ]+/, "").replace(/[-_]+/g, " ");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
};

/** File names as people write them: "about-me" → "About me". Dates and names with spaces stay as they are. */
export const noteLabel = (name: string) => {
  const plain = name.replace(/\.md$/, "");
  const words = /^[a-z]+(?:[-_][a-z]+)*$/.test(plain) ? plain.replace(/[-_]/g, " ") : plain;
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Finds the note a [[link]] or a URL means: the exact path first, then the file name. */
export function resolveNote(target: string, nodes: MemoryNode[]): string | null {
  const notes = nodes.filter((n) => n.kind === "note");
  const wanted = target.trim().toLowerCase().replace(/\.md$/, "");
  const of = (n: MemoryNode) => n.path.toLowerCase().replace(/\.md$/, "");
  return (
    notes.find((n) => of(n) === wanted) ??
    notes.find((n) => of(n).endsWith(`/${wanted}`)) ??
    notes.find((n) => n.name.toLowerCase().replace(/\.md$/, "") === wanted)
  )?.path ?? null;
}

/**
 * Cuts Markdown into blocks at blank lines, keeping code fences and frontmatter whole.
 * Joining the pieces gives back exactly the same text, so editing one block never changes another.
 */
export interface Block {
  text: string;
  /** The line breaks that follow it. */
  gap: string;
}

export function splitBlocks(source: string): Block[] {
  const lines = source.split(/(?<=\n)/);
  const blocks: Block[] = [];
  let text = "";
  let gap = "";
  let fence: string | null = null;
  let front = /^---\r?\n/.test(source);
  let first = true;

  const push = () => {
    if (!text && !gap) return;
    // Move the last line's own break into the gap.
    const tail = /\r?\n$/.exec(text)?.[0] ?? "";
    blocks.push({ text: tail ? text.slice(0, -tail.length) : text, gap: tail + gap });
    text = "";
    gap = "";
  };

  for (const line of lines) {
    const blank = !fence && !front && /^\s*$/.test(line);
    if (blank) {
      gap += line;
      continue;
    }
    const heading = !fence && !front && /^#{1,6}\s/.test(line);
    if (gap || (text && (heading || /^#{1,6}\s.*\r?\n?$/.test(text)))) push();
    text += line;
    if (front) {
      if (!first && /^---\s*$/.test(line.trim())) {
        front = false;
        push();
      }
    } else {
      const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark && !fence) fence = mark;
      else if (fence && mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    }
    first = false;
  }
  push();
  return blocks;
}

export const joinBlocks = (blocks: Block[]) => blocks.map((b) => b.text + b.gap).join("");

/** Ticks or unticks the nth checkbox of a block. */
export function toggleCheckbox(text: string, index: number): string {
  let seen = -1;
  return text.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/gm, (whole, before: string, mark: string, after: string) =>
    ++seen === index ? `${before}${mark === " " ? "x" : " "}${after}` : whole,
  );
}

/** Reads "key: value" lines of the frontmatter. Lists and nested values are shown as written. */
export function properties(front: string): [string, string][] {
  return front
    .split("\n")
    .filter((line) => /^[\w -]+:/.test(line))
    .map((line) => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^["'[]|["'\]]$/g, "")] as [string, string];
    });
}

export interface Placed {
  path: string;
  title: string;
  links: number;
  group: string;
  x: number;
  y: number;
}

/** The map shows what the owner knows, not the folder guides and templates that come with the vault. */
export function knowledgeOnly(graph: MemoryGraph): MemoryGraph {
  const keep = (path: string) => !/(^|\/)(README|AGENTS)\.md$|^90-system\//i.test(path);
  const nodes = graph.nodes.filter((n) => keep(n.path));
  return { nodes, edges: graph.edges.filter(([a, b]) => keep(a) && keep(b)) };
}

/** One note in the middle, the ones it touches around it. */
export function layoutAround(graph: MemoryGraph, center: string, width: number, height: number): Placed[] {
  const others = graph.nodes.filter((n) => n.path !== center);
  return graph.nodes.map((n) => {
    const angle = (others.indexOf(n) / Math.max(1, others.length)) * Math.PI * 2 - Math.PI * 0.75;
    const away = n.path === center ? 0 : 1;
    return {
      path: n.path,
      title: n.title,
      links: n.links,
      group: n.path.includes("/") ? n.path.split("/")[0]! : "",
      x: width / 2 + Math.cos(angle) * width * 0.33 * away,
      y: height / 2 - 10 + Math.sin(angle) * height * 0.33 * away,
    };
  });
}

/** A small force layout, worked out once. The same notes always land in the same place. */
export function layoutGraph(graph: MemoryGraph, width: number, height: number): Placed[] {
  const groups = [...new Set(graph.nodes.map((n) => n.path.split("/")[0]!))].sort();
  const points = graph.nodes.map((n, i) => {
    const group = n.path.includes("/") ? n.path.split("/")[0]! : "";
    const angle = (groups.indexOf(n.path.split("/")[0]!) / Math.max(1, groups.length)) * Math.PI * 2 + i * 0.35;
    const radius = 0.2 + ((i * 0.618) % 1) * 0.22;
    return { path: n.path, title: n.title, links: n.links, group, x: width * (0.5 + Math.cos(angle) * radius), y: height * (0.5 + Math.sin(angle) * radius), vx: 0, vy: 0 };
  });
  const index = new Map(points.map((p, i) => [p.path, i]));
  const edges = graph.edges.flatMap(([a, b]) => {
    const from = index.get(a);
    const to = index.get(b);
    return from === undefined || to === undefined ? [] : [[points[from]!, points[to]!] as const];
  });
  const ideal = Math.sqrt((width * height) / Math.max(4, points.length)) * 0.72;
  const rounds = points.length > 250 ? 90 : 260;

  for (let round = 0; round < rounds; round++) {
    const heat = 1 - round / rounds;
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const a = points[i]!;
        const b = points[j]!;
        const dx = a.x - b.x || 0.01 * (i + 1);
        const dy = a.y - b.y || 0.01 * (j + 1);
        const distance = Math.max(8, Math.hypot(dx, dy));
        const push = (ideal * ideal) / (distance * distance);
        a.vx += (dx / distance) * push * 9;
        a.vy += (dy / distance) * push * 9;
        b.vx -= (dx / distance) * push * 9;
        b.vy -= (dy / distance) * push * 9;
      }
    }
    for (const [a, b] of edges) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.max(1, Math.hypot(dx, dy));
      const pull = ((distance - ideal) / distance) * 0.09;
      a.vx += dx * pull;
      a.vy += dy * pull;
      b.vx -= dx * pull;
      b.vy -= dy * pull;
    }
    for (const p of points) {
      p.vx += (width / 2 - p.x) * 0.012 * (height / width);
      p.vy += (height / 2 - p.y) * 0.02;
      const speed = Math.hypot(p.vx, p.vy);
      const limit = 26 * heat + 1;
      const scale = speed > limit ? limit / speed : 1;
      p.x += p.vx * scale;
      p.y += p.vy * scale;
      p.vx *= 0.6;
      p.vy *= 0.6;
    }
  }

  // Fit to the frame, leaving room for the names under the dots.
  const pad = { x: Math.min(90, width * 0.14), top: 50, bottom: 60 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const fit = (value: number, min: number, max: number, from: number, to: number) => (max - min < 1 ? (from + to) / 2 : from + ((value - min) / (max - min)) * (to - from));
  return points.map(({ vx: _vx, vy: _vy, ...p }) => ({
    ...p,
    x: fit(p.x, minX, maxX, pad.x, width - pad.x),
    y: fit(p.y, minY, maxY, pad.top, height - pad.bottom),
  }));
}

export const isReadme = (path: string) => /(?:^|\/)README\.md$/i.test(path);
export const parentPath = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const joinPath = (folder: string, name: string) => folder ? folder + "/" + name : name;

export function validMemoryName(value: string) {
  const name = value.trim();
  return !!name && name.length <= 120 && !name.startsWith(".") && !name.endsWith(".")
    && !/[\\/:*?"<>|#^\[\]\p{Cc}]/u.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name);
}

export function copyPath(node: MemoryNode, nodes: MemoryNode[]): string {
  const used = new Set(nodes.map((item) => item.path.toLowerCase()));
  const parent = parentPath(node.path);
  const suffix = node.kind === "note" ? node.name.match(/\.md$/i)?.[0] ?? "" : "";
  const stem = suffix ? node.name.slice(0, -suffix.length) : node.name;
  let n = 1;
  for (;;) {
    const candidate = joinPath(parent, stem + " copy" + (n > 1 ? " " + n : "") + suffix);
    if (!used.has(candidate.toLowerCase())) return candidate;
    n++;
  }
}

