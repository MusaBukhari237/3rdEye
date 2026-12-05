"use client";

import { useState } from "react";
import { shortcutOf, useCommands } from "@/lib/shortcuts";
import { Sheet } from "@/components/Sheet";
import type { SaveSettings } from "./Controls";

const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const NAMES: Record<string, string> = MAC ? { Ctrl: "⌃", Alt: "⌥", Shift: "⇧", Meta: "⌘", Space: "Space" } : { Meta: "Win" };

/** Keys as little caps, one for each. */
function Caps({ keys, big }: { keys: string; big?: boolean }) {
  // "Ctrl++" has a plus as its key.
  const parts = keys.endsWith("++") ? [...keys.slice(0, -2).split("+"), "+"] : keys.split("+");
  return <span className={big ? "keys-caps big" : "keys-caps"} aria-label={keys}>{parts.map((part, index) => <kbd key={index}>{NAMES[part] ?? part}</kbd>)}</span>;
}

export function Shortcuts({ shortcuts, save }: { shortcuts: Record<string, string>; save: SaveSettings }) {
  const commands = useCommands();
  const [id, setId] = useState<string | null>(null);
  const [keys, setKeys] = useState("");
  const current = commands.find((command) => command.id === id);
  const conflict = keys && commands.find((command) => command.id !== id && (shortcuts[command.id] ?? command.keys) === keys);
  const valid = keys.includes("+") || /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(keys);
  async function change(next: string | null) {
    if (!id) return;
    const bindings = { ...shortcuts };
    if (next === null) delete bindings[id];
    else bindings[id] = next;
    if (await save({ shortcuts: bindings })) setId(null);
  }
  const sorted = [...commands].sort((a, b) => a.title.localeCompare(b.title));
  const group = (title: string, items: typeof commands) => !!items.length && <section className="keys-group">
    <h3 className="notice-head">{title}</h3>
    <ul className="keys-list">{items.map((command) => {
      const bound = shortcuts[command.id] ?? command.keys;
      return <li key={command.id}>
        <button type="button" aria-label={"Change shortcut for " + command.title} onClick={() => { setId(command.id); setKeys(""); }}>
          <span>{command.title}{shortcuts[command.id] !== undefined && <small>Yours</small>}</span>
          {bound ? <Caps keys={bound} /> : <em>Add keys</em>}
        </button>
      </li>;
    })}</ul>
  </section>;
  return <div className="space-y-5">
    {!commands.length && <p className="text-muted">Open a page to see its commands here.</p>}
    {group("Anywhere on your computer", sorted.filter((command) => command.global))}
    {group("Inside 3rdEye", sorted.filter((command) => !command.global))}
    {!!Object.keys(shortcuts).length && <button type="button" className="btn" onClick={() => void save({ shortcuts: {} })}>Put all back as they were</button>}
    {current && <Sheet label={"Shortcut for " + current.title} onClose={() => setId(null)} width="29rem">
      <div className="space-y-4">
        <p className="text-sm text-muted">Press the keys together: Ctrl, Alt, Shift or ⌘ with a letter, or one F key.</p>
        <div className="keys-record" data-autofocus tabIndex={0} role="textbox" aria-label="Press your keys" onKeyDown={(event) => {
          if (event.key === "Tab" || event.key === "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          const value = shortcutOf(event);
          if (value) setKeys(value);
        }}>{keys ? <Caps keys={keys} big /> : <span>Press your keys</span>}</div>
        {conflict && <p role="alert" className="text-danger">Already used by {conflict.title}.</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" type="button" disabled={!valid || !!conflict} onClick={() => void change(keys)}>Save</button>
          <button className="btn" type="button" onClick={() => void change("")}>No keys</button>
          {shortcuts[current.id] !== undefined && <button className="btn" type="button" onClick={() => void change(null)}>Back to {current.keys || "none"}</button>}
        </div>
      </div>
    </Sheet>}
  </div>;
}

