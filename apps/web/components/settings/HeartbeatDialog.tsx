"use client";

import type { HeartbeatPart, HeartbeatSlot } from "@thirdeye/contract/live";
import { type FormEvent, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useParts } from "@/lib/heartbeat";
import { useSettings } from "@/lib/hooks";
import { CheckIcon, PlusIcon, TrashIcon } from "../icons";
import { NavIcon } from "../NavIcon";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { Loading } from "../ui";

const nameOf = (time: string) => {
  const hour = Number(time.slice(0, 2));
  return hour < 5 ? "Night" : hour < 12 ? "Morning" : hour < 14 ? "Noon" : hour < 18 ? "Afternoon" : "Evening";
};

/** When it looks, and what it looks at each time. Everything is on unless you switch it off. Saves as you go. */
export function HeartbeatDialog({ onClose }: { onClose: () => void }) {
  const settings = useSettings();
  const parts = useParts();
  const toast = useToast();
  const [time, setTime] = useState("13:00");
  const slots = settings.data?.["heartbeat.slots"];
  const on = settings.data?.["heartbeat.enabled"] !== false;

  async function save(patch: object) {
    try {
      await settings.mutate(api("/settings", { method: "PUT", body: patch }), {
        optimisticData: (current) => ({ ...current!, ...patch }),
        populateCache: true,
        revalidate: false,
        rollbackOnError: true,
      });
    } catch (error) {
      toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
    }
  }
  const saveSlots = (next: HeartbeatSlot[]) => save({ "heartbeat.slots": [...next].sort((a, b) => a.time.localeCompare(b.time)) });
  const flip = (slot: HeartbeatSlot, part: HeartbeatPart) =>
    saveSlots(slots!.map((other) => (other === slot ? { ...slot, off: slot.off.includes(part.id) ? slot.off.filter((id) => id !== part.id) : [...slot.off, part.id] } : other)));
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!slots || !time) return;
    if (slots.some((slot) => slot.time === time)) return toast({ message: "It already looks around then." });
    void saveSlots([...slots, { time, off: [] }]);
  };

  return (
    <Sheet label="When it looks around" onClose={onClose} width="42rem">
      {!slots || !parts.data ? (
        <Loading rows={2} />
      ) : (
        <div className="space-y-3">
          <label className="flex min-h-12 cursor-pointer items-center justify-between gap-4">
            <span>
              <span className="block font-medium">By itself, every day</span>
              <span className="block text-sm text-muted">Off means it only looks when you press the heart.</span>
            </span>
            <input type="checkbox" className="switch" checked={on} onChange={() => void save({ "heartbeat.enabled": !on })} />
          </label>
          <ul className={`space-y-3 transition-opacity ${on ? "" : "pointer-events-none opacity-45"}`}>
            {slots.map((slot) => (
              <li key={slot.time} className="tile p-4">
                <div className="mb-3 flex items-center gap-3">
                  <input
                    type="time"
                    className="num w-44 rounded-xl bg-transparent text-2xl! font-medium outline-none"
                    aria-label="Time"
                    defaultValue={slot.time}
                    onBlur={(event) => {
                      const next = event.target.value;
                      if (!next || next === slot.time) return;
                      if (slots.some((other) => other.time === next)) {
                        event.target.value = slot.time;
                        return;
                      }
                      void saveSlots(slots.map((other) => (other === slot ? { ...slot, time: next } : other)));
                    }}
                  />
                  <span className="text-muted">{nameOf(slot.time)}</span>
                  <button type="button" className="icon-btn -my-2 -mr-2 ml-auto" aria-label={`Remove ${slot.time}`} title="Remove" onClick={() => void saveSlots(slots.filter((other) => other !== slot))}>
                    <TrashIcon width={18} height={18} />
                  </button>
                </div>
                <ul className="flex flex-wrap gap-2">
                  {parts.data!.map((part) => {
                    const runs = !slot.off.includes(part.id);
                    return (
                      <li key={part.id}>
                        <button type="button" aria-pressed={runs} title={part.detail} className="part-pill" onClick={() => void flip(slot, part)}>
                          {runs ? <CheckIcon width={15} height={15} strokeWidth={2.8} /> : <NavIcon name={part.icon} width={15} height={15} />}
                          {part.label}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
          <form onSubmit={add} className="flex items-center gap-2">
            <input type="time" className="field w-40" aria-label="Another time" value={time} onChange={(event) => setTime(event.target.value)} />
            <button type="submit" className="btn" disabled={slots.length >= 24}>
              <PlusIcon width={18} height={18} /> Add a time
            </button>
          </form>
          <p className="text-sm text-muted">New tools join every time by themselves.</p>
        </div>
      )}
    </Sheet>
  );
}
