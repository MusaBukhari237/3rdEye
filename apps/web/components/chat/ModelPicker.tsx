"use client";

import type { AgentsState, ModelRole } from "@thirdeye/contract/agents";
import Link from "next/link";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { pickModels } from "@/lib/chat";
import { ConnectionMark } from "../ConnectionMark";
import { CheckIcon, MoreIcon, PlusIcon, SearchIcon, SparkIcon, StarIcon } from "../icons";
import { useToast } from "../Toast";

export interface ModelPickerProps {
  agents?: AgentsState;
  /** "" = automatic, "off", or a model id. */
  value: string;
  effort?: string;
  onChange: (model: string, effort: string) => void;
  role?: ModelRole;
  allowOff?: boolean;
  side?: "top" | "bottom";
  /** Goes up to open it from outside. */
  openSignal?: number;
}

const FAVOURITES = "*";
/** How hard it thinks, in words: quicker and cheaper at the top, slower and more careful at the bottom. */
const EFFORT: Record<string, string> = { minimal: "Fastest", low: "Quick", medium: "Balanced", high: "Careful", xhigh: "Very careful", max: "Deepest", ultra: "Deepest", default: "Usual" };
export const effortName = (id: string) => EFFORT[id] ?? id[0]!.toUpperCase() + id.slice(1);

const WIDTH = 600;
const HEIGHT = 440;
const EDGE = 12;

/**
 * Accounts on the left, models in the middle, effort on the right. Opens on favourites once there are some.
 * Drawn on top of everything, so it fits wherever its button is.
 */
export function ModelPicker({ agents, value, effort = "", onChange, role = "chat", allowOff = false, side = "bottom", openSignal = 0 }: ModelPickerProps) {
  const source = useSWR<AgentsState>(agents ? null : "/agents");
  const state = agents ?? source.data;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [account, setAccount] = useState("");
  const [stars, setStars] = useState<Record<string, boolean>>({});
  const [place, setPlace] = useState<React.CSSProperties>({});
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const ready = new Set(state?.connections.filter((c) => c.enabled && c.status === "ready").map((c) => c.id));
  const models = (state?.models ?? []).filter((m) => ready.has(m.connection_id)).map((m) => ({ ...m, starred: stars[m.id] ?? m.starred }));
  const pick = state?.roles[role];
  const automatic = models.find((m) => m.id === pick?.model);
  const chosen = models.find((m) => m.id === value);
  const shown = pickModels(models, query, account === FAVOURITES ? "*" : account);
  const current = chosen ?? (value === "" ? automatic : undefined);
  const level = effort || (value === "" ? (pick?.effort ?? "") : "") || current?.default_effort || "";
  const connection = (id: string) => state?.connections.find((c) => c.id === id);

  function show() {
    setQuery("");
    setAccount(models.some((m) => m.starred) ? FAVOURITES : "");
    setOpen(true);
  }
  function close(focus = true) {
    setOpen(false);
    if (focus) trigger.current?.focus();
  }
  function choose(model: string) {
    onChange(model, model === value ? effort : "");
    close();
  }
  async function star(id: string, starred: boolean) {
    setStars((all) => ({ ...all, [id]: starred }));
    try {
      await api("/agents/models/star", { method: "PUT", body: { id, starred } });
    } catch (error) {
      setStars((all) => ({ ...all, [id]: !starred }));
      toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
    }
  }

  useEffect(() => {
    if (openSignal) show();
    // Only when asked from outside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal]);

  useLayoutEffect(() => {
    if (!open) return;
    const fit = () => {
      const button = trigger.current?.getBoundingClientRect();
      if (!button) return;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
      const width = Math.min(WIDTH * rem, window.innerWidth - 2 * EDGE);
      const above = button.top - 2 * EDGE;
      const below = window.innerHeight - button.bottom - 2 * EDGE;
      const up = side === "top" ? above > 260 || above > below : below < 260 && above > below;
      setPlace({
        width,
        height: Math.min(HEIGHT * rem, up ? above : below),
        left: Math.max(EDGE, Math.min(button.left, window.innerWidth - width - EDGE)),
        ...(up ? { bottom: window.innerHeight - button.top + 8 } : { top: button.bottom + 8 }),
      });
    };
    fit();
    window.addEventListener("resize", fit);
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("resize", fit);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [open, side]);

  function keys(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      return close();
    }
    const n = Number(event.key);
    if ((event.ctrlKey || event.metaKey) && n >= 1 && n <= 9 && shown[n - 1]) {
      event.preventDefault();
      return choose(shown[n - 1]!.id);
    }
    if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT" && shown[0]) {
      event.preventDefault();
      return choose(shown[0].id);
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const rows = [...(panel.current?.querySelectorAll<HTMLElement>("[data-model]") ?? [])];
      const at = rows.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
    }
  }

  const label = value === "off" ? "Off" : (chosen?.name ?? (value ? value.split("/").at(-1)! : "Automatic"));
  return (
    <>
      <button ref={trigger} type="button" className="model-button" aria-haspopup="dialog" aria-expanded={open} title="Model and effort" onClick={() => (open ? close() : show())}>
        {current ? <ConnectionMark kind={current.kind} size={17} plain /> : <SparkIcon width={17} height={17} className="shrink-0" />}
        <span className="truncate">{label}</span>
        {level && level !== "default" && value !== "off" && <span className="shrink-0 text-muted">{effortName(level)}</span>}
        <MoreIcon width={14} height={14} strokeWidth={2.4} className="shrink-0 text-muted" />
      </button>
      {open &&
        createPortal(
          <div ref={panel} role="dialog" aria-label="Choose a model" className="model-panel" style={place} onKeyDown={keys}>
            <div role="group" aria-label="Accounts" className="model-accounts">
              <button type="button" aria-pressed={account === FAVOURITES} aria-label="Favourites" title="Favourites" onClick={() => setAccount(FAVOURITES)}>
                <StarIcon width={20} height={20} fill="currentColor" />
              </button>
              <button type="button" aria-pressed={account === ""} aria-label="All models" title="All models" onClick={() => setAccount("")}>
                <SparkIcon width={20} height={20} />
              </button>
              <hr />
              {state?.connections
                .filter((c) => ready.has(c.id))
                .map((c) => (
                  <button key={c.id} type="button" aria-pressed={account === c.id} aria-label={c.label} title={c.label} onClick={() => setAccount(c.id)}>
                    <ConnectionMark kind={c.kind} size={20} plain />
                  </button>
                ))}
              <Link href="/settings#ai" aria-label="Connect another account" title="Connect another account" className="mt-auto" onClick={() => setOpen(false)}>
                <PlusIcon width={19} height={19} />
              </Link>
            </div>

            <div className="flex min-h-0 min-w-0 flex-col">
              <label className="model-search">
                <SearchIcon width={18} height={18} className="shrink-0 text-muted" />
                <input autoFocus aria-label="Search models" placeholder="Search models" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} />
              </label>
              <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {!query && (
                  <li>
                    <button type="button" data-model aria-pressed={value === ""} className="model-row" onClick={() => choose("")}>
                      <SparkIcon width={18} height={18} className="shrink-0 text-accent" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">Automatic</span>
                        <span className="block truncate text-xs text-muted">{automatic ? `${automatic.name} now` : (pick?.why ?? "")}</span>
                      </span>
                      {value === "" && <CheckIcon width={17} height={17} strokeWidth={2.4} />}
                    </button>
                  </li>
                )}
                {shown.map((model, i) => (
                  <li key={model.id} className="group/model relative">
                    <button type="button" data-model aria-pressed={value === model.id} className="model-row" onClick={() => choose(model.id)}>
                      <ConnectionMark kind={model.kind} size={18} plain />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{model.name}</span>
                        {(state?.connections.filter((c) => c.kind === model.kind).length ?? 0) > 1 && <span className="block truncate text-xs text-muted">{connection(model.connection_id)?.label}</span>}
                      </span>
                      {model.free && <span className="chip">Free</span>}
                      {value === model.id ? <CheckIcon width={17} height={17} strokeWidth={2.4} className="mr-8" /> : i < 9 ? <kbd className="model-key">Ctrl {i + 1}</kbd> : <span className="w-8" />}
                    </button>
                    <button type="button" className="model-star" aria-pressed={model.starred} aria-label={`${model.starred ? "Remove" : "Add"} ${model.name} ${model.starred ? "from" : "to"} favourites`} onClick={() => void star(model.id, !model.starred)}>
                      <StarIcon width={16} height={16} fill={model.starred ? "currentColor" : "none"} />
                    </button>
                  </li>
                ))}
                {shown.length === 0 && (
                  <li className="px-3 py-6 text-center text-sm text-muted">
                    {models.length === 0 ? (
                      <>
                        No AI is connected yet.
                        <Link href="/settings#ai" className="btn mt-3" onClick={() => setOpen(false)}>
                          Connect yours
                        </Link>
                      </>
                    ) : query ? (
                      "Nothing by that name."
                    ) : (
                      "Star a model and it shows up here."
                    )}
                  </li>
                )}
                {allowOff && !query && (
                  <li className="mt-1 border-t border-line pt-1">
                    <button type="button" data-model aria-pressed={value === "off"} className="model-row text-muted" onClick={() => choose("off")}>
                      <span className="flex-1">Off</span>
                      {value === "off" && <CheckIcon width={17} height={17} strokeWidth={2.4} />}
                    </button>
                  </li>
                )}
              </ul>
            </div>

            <div role="group" aria-label="Effort" className="model-efforts">
              <p>Effort</p>
              {current?.efforts.length ? (
                current.efforts.map((id) => (
                  <button key={id} type="button" aria-pressed={level === id} onClick={() => onChange(value, id === current.default_effort && role !== "page" ? "" : id)}>
                    <span className="flex-1">{effortName(id)}</span>
                    {level === id ? <CheckIcon width={16} height={16} strokeWidth={2.4} /> : id === current.default_effort && <span className="text-xs text-muted">Usual</span>}
                  </button>
                ))
              ) : (
                <span className="block px-2.5 text-sm text-muted">{value === "off" ? "It is off" : "It decides by itself"}</span>
              )}
            </div>
          </div>,
          document.querySelector("dialog[open]") ?? document.body,
        )}
    </>
  );
}
