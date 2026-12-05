"use client";

import type { Settings } from "@thirdeye/contract";
import type { InstalledTool } from "@thirdeye/contract/tools";
import { type ComponentType, type PointerEvent, type SVGProps, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { CaptureIcon, CheckIcon, ChevronIcon, DotsIcon, MicIcon, PlusIcon, SunIcon } from "../icons";
import { NavIcon } from "../NavIcon";
import { Segmented } from "../ui";

type Edge = "left" | "right" | "top" | "bottom";
interface Preferences {
  enabled: boolean;
  edge: Edge;
  items: string[];
}
interface NativeResult {
  edge?: Edge;
  shortcutErrors?: string[];
}
interface Item {
  id: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  href?: string;
  tool?: string;
  command?: string;
}

const native = () => (window as Window & { __TAURI__?: { core: { invoke: (command: string, args: object) => Promise<NativeResult | null> } } }).__TAURI__?.core;
const action = (name: string) => native()?.invoke("dock_action", { name });
const words = (error: unknown) => (typeof error === "string" ? error : errorMessage(error));

const Shot = (props: SVGProps<SVGSVGElement>) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <path d="M8.500 4H7a3 3 0 0 0-3 3v1.500M15.500 4H17a3 3 0 0 1 3 3v1.500M8.500 20H7a3 3 0 0 1-3-3v-1.500M15.500 20H17a3 3 0 0 0 3-3v-1.500" />
    <circle cx="12" cy="12" r="2.600" />
  </svg>
);
/* eslint-disable-next-line @next/next/no-img-element */
const Mark = () => <img src="/mark.svg" alt="" draggable={false} />;

const BUILT_IN: Item[] = [
  { id: "chat", label: "Chat", icon: Mark, href: "/chat" },
  { id: "today", label: "Today", icon: SunIcon, href: "/" },
  { id: "capture", label: "Capture", icon: CaptureIcon, href: "/capture" },
  { id: "mic", label: "Say something", icon: MicIcon },
  { id: "screenshot", label: "Screenshot", icon: Shot },
];
const DEFAULTS: Preferences = { enabled: true, edge: "right", items: BUILT_IN.map((item) => item.id) };
const EDGES: { value: Edge; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "top", label: "Top" },
  { value: "right", label: "Right" },
  { value: "bottom", label: "Bottom" },
];

function read(value: unknown): Preferences {
  const saved = (value && typeof value === "object" ? value : {}) as Partial<Preferences>;
  return {
    enabled: saved.enabled !== false,
    edge: EDGES.some((edge) => edge.value === saved.edge) ? saved.edge! : DEFAULTS.edge,
    items: Array.isArray(saved.items) ? [...new Set(saved.items.filter((item) => typeof item === "string"))] : DEFAULTS.items,
  };
}

/** The strip at the edge of the screen. The Windows app shows this page in a small see-through window of its own. */
export function Dock() {
  const { data, mutate } = useSWR<Settings>("/settings", api);
  const { data: tools } = useSWR<InstalledTool[]>("/tools", api, { shouldRetryOnError: false });
  const [editing, setEditing] = useState(false);
  const [moved, setMoved] = useState<Edge>();
  const [problem, setProblem] = useState("");
  const [shortcutErrors, setShortcutErrors] = useState<string[]>([]);
  const [over, setOver] = useState(-1);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const lifted = useRef("");
  const prefs = read(data?.dock);
  const edge = moved ?? prefs.edge;
  const items: Item[] = [
    ...BUILT_IN,
    ...(tools ?? []).flatMap((tool) =>
      tool.enabled
        ? (tool.manifest.commands ?? [])
            .filter((command) => command.dock)
            .map((command) => ({
              id: `tool:${tool.id}:${command.id}`,
              label: command.title,
              icon: (props: SVGProps<SVGSVGElement>) => <NavIcon name={command.icon ?? tool.manifest.icon} {...props} />,
              tool: tool.id,
              command: command.id,
            }))
        : [],
    ),
  ];
  const chosen = prefs.items.flatMap((id) => items.find((item) => item.id === id) ?? []);
  const rest = items.filter((item) => !prefs.items.includes(item.id));

  useEffect(() => {
    const update = (event: Event) => setMoved((event as CustomEvent<Edge>).detail);
    window.addEventListener("thirdeye-dock-edge", update);
    action("state")
      ?.then((state) => {
        setMoved(state?.edge);
        setShortcutErrors(state?.shortcutErrors ?? []);
      })
      .catch(() => {});
    return () => window.removeEventListener("thirdeye-dock-edge", update);
  }, []);
  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => setProblem(""), 6_000);
    return () => clearTimeout(timer);
  }, [problem]);

  async function save(patch: Partial<Preferences>) {
    setProblem("");
    const dock = { ...prefs, ...patch };
    try {
      await mutate(api<Settings>("/settings", { method: "PUT", body: { dock } }), { optimisticData: { ...data!, dock }, revalidate: false, rollbackOnError: true });
    } catch (error) {
      setProblem(words(error));
    }
  }
  async function run(item: Item) {
    setProblem("");
    try {
      if (item.tool) await api(`/tools/${encodeURIComponent(item.tool)}/command`, { method: "POST", body: { id: item.command } });
      else if (native()) await action(item.id);
      else if (item.href) window.location.assign(item.href);
      else setProblem("This works in the 3rdEye app.");
    } catch (error) {
      setProblem(words(error));
    }
  }
  async function edit(open: boolean) {
    try {
      await action(open ? "edit" : "done");
      if (open) setShortcutErrors((await action("state"))?.shortcutErrors ?? []);
      setEditing(open);
    } catch (error) {
      setProblem(words(error));
    }
  }
  /** Puts an item at a place in the row. */
  function place(id: string, at: number) {
    const others = prefs.items.filter((item) => item !== id);
    others.splice(Math.max(0, Math.min(at, others.length)), 0, id);
    void save({ items: others });
  }

  // Take the empty end of the dock and throw it to another edge.
  function grab(event: PointerEvent<HTMLElement>) {
    if (!native() || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.screenX, y: event.screenY };
    void action("drag-start")?.catch((error) => setProblem(words(error)));
  }
  async function drop(event: PointerEvent<HTMLElement>) {
    if (!drag.current) return;
    const far = Math.hypot(event.screenX - drag.current.x, event.screenY - drag.current.y) > 18;
    drag.current = null;
    try {
      const result = await action(far ? "drag-end" : "drag-cancel");
      if (result?.edge) {
        setMoved(result.edge);
        void mutate();
      }
    } catch (error) {
      setProblem(words(error));
    }
  }

  if (editing) {
    return (
      <section className="desktop-dock float" data-edge={edge} data-editing aria-label="Change the dock">
        <header>
          <h1>Your dock</h1>
          <button type="button" className="btn btn-primary" onClick={() => void edit(false)}>
            Done
          </button>
        </header>
        <div className="dock-choices">
          <ul>
            {chosen.map((item, i) => (
              <li
                key={item.id}
                draggable
                data-over={over === i ? "" : undefined}
                onDragStart={(event) => {
                  lifted.current = item.id;
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setOver(i);
                }}
                onDragEnd={() => setOver(-1)}
                onDrop={(event) => {
                  event.preventDefault();
                  setOver(-1);
                  if (lifted.current && lifted.current !== item.id) place(lifted.current, i);
                }}
              >
                <button type="button" className="dock-pick" aria-pressed="true" onClick={() => void save({ items: prefs.items.filter((id) => id !== item.id) })}>
                  <CheckIcon width={15} height={15} strokeWidth={3} />
                </button>
                <span className="dock-glyph">
                  <item.icon />
                </span>
                <span className="flex-1 truncate">{item.label}</span>
                <button type="button" className="icon-btn" disabled={!i} aria-label={`${item.label} earlier`} onClick={() => place(item.id, i - 1)}>
                  <ChevronIcon width={18} height={18} className="-rotate-90" />
                </button>
              </li>
            ))}
            {rest.map((item) => (
              <li key={item.id}>
                <button type="button" className="dock-pick" aria-pressed="false" aria-label={`Add ${item.label}`} onClick={() => void save({ items: [...prefs.items, item.id] })}>
                  <PlusIcon width={15} height={15} strokeWidth={2.6} />
                </button>
                <span className="dock-glyph opacity-60">
                  <item.icon />
                </span>
                <span className="flex-1 truncate text-muted">{item.label}</span>
              </li>
            ))}
          </ul>
        </div>
        <footer>
          <Segmented label="Edge" value={edge} options={EDGES} onChange={(next) => (setMoved(next), void save({ edge: next }))} />
          {[...shortcutErrors, problem].filter(Boolean).map((text) => (
            <p className="dock-status" role="status" key={text}>
              {text}
            </p>
          ))}
        </footer>
      </section>
    );
  }
  return (
    <nav className="desktop-dock float" data-edge={edge} aria-label="3rdEye">
      <div className="dock-buttons">
        {chosen.map((item) => (
          <button key={item.id} type="button" className="dock-button" data-id={item.id} aria-label={item.label} title={item.label} onClick={() => void run(item)}>
            <item.icon />
          </button>
        ))}
      </div>
      <button
        type="button"
        className="dock-more"
        title="Click to change it, drag to another edge"
        aria-label="Change the dock"
        onPointerDown={grab}
        onPointerUp={(event) => void drop(event)}
        onPointerCancel={() => {
          drag.current = null;
          void action("drag-cancel")?.catch(() => {});
        }}
        onClick={() => void edit(true)}
      >
        <DotsIcon width={20} height={20} />
      </button>
      {problem && (
        <p role="status" className="dock-status">
          {problem}
        </p>
      )}
    </nav>
  );
}
