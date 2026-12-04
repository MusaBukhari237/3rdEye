"use client";

import type { Heartbeat, HeartbeatSource, MailAccount, Settings } from "@thirdeye/contract";
import { useState } from "react";
import useSWR from "swr";
import { CloseIcon, PlusIcon } from "@/components/icons";
import { KEYS, useNow, useSettings } from "@/lib/hooks";
import { formatWhen } from "@/lib/time";

const SOURCES: { id: HeartbeatSource; name: string; hint: string }[] = [
  { id: "todos", name: "To-dos", hint: "Late ones, duplicates, things you forgot" },
  { id: "memory", name: "Memory", hint: "Dates, promises and open questions in your notes" },
  { id: "chats", name: "Unread AI chats", hint: "T3 Code and Claude on your PC. Turn on “Share unread AI chats” in the desktop app’s tray menu." },
  { id: "email", name: "Email", hint: "New mail in your connected inboxes" },
];

export function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-8 w-14 shrink-0 rounded-full transition-colors duration-300 ${checked ? "bg-lime" : "bg-surface-2"}`}
      style={{ boxShadow: "var(--well)" }}
    >
      <span className={`absolute top-1 left-1 size-6 rounded-full shadow-md transition-transform duration-300 ease-[var(--ease)] ${checked ? "translate-x-6 bg-black" : "bg-muted"}`} />
    </button>
  );
}

export function HeartbeatSettings({ settings, save }: { settings: Settings; save: (patch: Partial<Settings>) => Promise<boolean> }) {
  const { data, mutate } = useSWR<Heartbeat>(KEYS.heartbeat);
  const mail = useSWR<MailAccount[]>(KEYS.mail);
  const { timezone } = useSettings();
  const now = useNow();
  const [draft, setDraft] = useState<Record<number, string>>({});
  const enabled = settings["heartbeat.enabled"] ?? true;
  const times = settings["heartbeat.times"] ?? ["09:00", "18:00"];
  const sources = settings["heartbeat.sources"] ?? ["todos", "memory"];

  const change = async (patch: Partial<Settings>) => {
    await save(patch);
    void mutate();
  };
  const setTimes = (next: string[]) => {
    setDraft({});
    void change({ "heartbeat.times": [...new Set(next)].sort() });
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Check things for me</p>
          <p className="text-sm text-muted">
            {!enabled ? "Off" : data?.next_run ? `Next: ${formatWhen(data.next_run, timezone, now)}` : "Add a time below"}
          </p>
        </div>
        <Switch checked={enabled} label="Check things for me" onChange={(value) => void change({ "heartbeat.enabled": value })} />
      </div>

      <div className={enabled ? "" : "opacity-50"}>
        <span className="label">Every day at</span>
        <ul className="flex flex-wrap gap-2">
          {times.map((time, i) => (
            <li key={time} className="flex items-center rounded-full bg-surface-2 pl-4">
              <input
                type="time"
                aria-label={`Check time ${i + 1}`}
                className="min-h-11 bg-transparent outline-none"
                value={draft[i] ?? time}
                onChange={(event) => setDraft((all) => ({ ...all, [i]: event.target.value }))}
                onBlur={() => {
                  const next = draft[i];
                  if (next && next !== time) setTimes(times.map((t, n) => (n === i ? next : t)));
                  else setDraft({});
                }}
              />
              <button type="button" className="icon-btn" aria-label={`Remove ${time}`} onClick={() => setTimes(times.filter((_, n) => n !== i))}>
                <CloseIcon width={15} height={15} />
              </button>
            </li>
          ))}
          {times.length < 8 && (
            <li>
              <button
                type="button"
                className="btn"
                onClick={() => setTimes([...times, ["13:00", "21:00", "07:00", "11:00", "16:00", "19:00", "23:00", "05:00"].find((t) => !times.includes(t))!])}
              >
                <PlusIcon width={17} height={17} /> Add a time
              </button>
            </li>
          )}
        </ul>
      </div>

      <div className={enabled ? "" : "opacity-50"}>
        <span className="label">What it looks at</span>
        <ul className="space-y-1">
          {SOURCES.map((source) => (
            <li key={source.id} className="flex items-center gap-4 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block">{source.name}</span>
                <span className="block text-sm text-muted">{source.id === "email" && mail.data?.length === 0 ? "Connect an inbox under Email first" : source.hint}</span>
              </span>
              <Switch
                checked={sources.includes(source.id)}
                label={source.name}
                onChange={(on) => void change({ "heartbeat.sources": on ? [...sources, source.id] : sources.filter((s) => s !== source.id) })}
              />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
