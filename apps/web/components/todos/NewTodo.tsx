"use client";

import { type FormEvent, useState } from "react";
import { guessArt } from "@/lib/cover";
import { Thumb } from "@/components/Thumb";
import { useNow, useSettings, useTodoActions } from "@/lib/hooks";
import { addDays, atTime, dayKey, END_OF_DAY } from "@/lib/time";
import { Sheet } from "../Sheet";
import { Segmented } from "../ui";

type Day = "none" | "today" | "tomorrow";

/** The fast way in: a title, a day, done. The picture appears while you type. */
export function NewTodo({ project, onClose }: { project: string; onClose: (openId?: string) => void }) {
  const { add } = useTodoActions();
  const { timezone } = useSettings();
  const now = useNow();
  const [title, setTitle] = useState("");
  const [gist, setGist] = useState("");
  const [day, setDay] = useState<Day>("none");
  const [saving, setSaving] = useState(false);
  const art = guessArt(title) ?? "idea";

  async function save(event: FormEvent, details = false) {
    event.preventDefault();
    const name = title.trim();
    if (!name || saving) return;
    setSaving(true);
    const due = atTime(addDays(dayKey(now, timezone), day === "tomorrow" ? 1 : 0), END_OF_DAY.hour, END_OF_DAY.minute, timezone);
    const saved = await add({
      title: name,
      ...(gist.trim() ? { gist: gist.trim() } : {}),
      ...(project ? { project } : {}),
      ...(day !== "none" ? { due_at: due.toISOString() } : {}),
    });
    setSaving(false);
    // Stay open with the text if it could not be saved.
    if (saved) onClose(details ? saved.id : undefined);
  }

  return (
    <Sheet label="New to-do" onClose={() => onClose()} width="34rem">
      <form onSubmit={save} className="space-y-4">
        <div className="flex gap-4">
          <span key={art} className="relative isolate size-28 shrink-0 animate-[pop_0.3s_var(--ease)] overflow-hidden rounded-3xl">
            <Thumb thumb={{ kind: "art", name: art }} />
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <input
              className="field text-lg! font-medium"
              data-autofocus
              aria-label="Title"
              placeholder="What needs doing?"
              maxLength={500}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            <input
              className="field"
              aria-label="Why, in one line"
              placeholder="Why, in one line (helps you recall it)"
              maxLength={160}
              value={gist}
              onChange={(event) => setGist(event.target.value)}
            />
          </div>
        </div>
        <Segmented
          label="Due"
          value={day}
          options={[
            { value: "none", label: "No date" },
            { value: "today", label: "Today" },
            { value: "tomorrow", label: "Tomorrow" },
          ]}
          onChange={setDay}
        />
        <div className="flex gap-2">
          <button type="submit" className="btn btn-primary min-h-12 flex-1" disabled={!title.trim() || saving}>
            Add
          </button>
          <button type="button" className="btn min-h-12" disabled={!title.trim() || saving} onClick={(event) => void save(event, true)}>
            Add with details
          </button>
        </div>
      </form>
    </Sheet>
  );
}
