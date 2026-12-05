"use client";

import type { Todo, TodoStage, TodoStep } from "@thirdeye/contract";
import { type CSSProperties, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { gistOf, thumbOf } from "@/lib/cover";
import { useNow, useSettings, useTodoActions } from "@/lib/hooks";
import {
  addDays,
  atTime,
  dayKey,
  END_OF_DAY,
  formatWhen,
  isoToLocalInput,
  localInputToIso,
  type ReminderPreset,
  reminderPreset,
} from "@/lib/time";
import { DAYS, repeatLabel, weekday } from "@/lib/repeat";
import { PRIORITY_LABELS } from "@/lib/todos";
import { useAfterTap } from "@/lib/useAfterTap";
import { askAgent } from "../agent/Composer";
import { BellIcon, CalendarIcon, CheckIcon, ChevronIcon, CloseIcon, ImageIcon, PlusIcon, SparkIcon, TrashIcon } from "../icons";
import { Markdown } from "../Markdown";
import { Menu, MenuItem } from "../Menu";
import { Picker } from "../Picker";
import { Sheet } from "../Sheet";
import { Segmented } from "../ui";
import { Thumb, tintOf, tintStyle } from "../Thumb";
import { CoverPicker, pastedImage, useCoverUpload } from "./CoverPicker";
import { ProjectCombobox } from "./ProjectCombobox";

/** Fields being typed. Anything not in here shows the saved value. */
interface Draft {
  title?: string;
  gist?: string;
  description?: string;
  project?: string;
  due?: string;
  remind?: string;
}

function patchFor(draft: Draft, todo: Todo, timezone: string): Partial<Todo> {
  const patch: Partial<Todo> = {};
  const title = draft.title?.trim();
  if (title && title !== todo.title) patch.title = title;
  const gist = draft.gist?.trim();
  if (gist !== undefined && gist !== (todo.gist ?? "")) patch.gist = gist;
  if (draft.description !== undefined && draft.description !== todo.description) patch.description = draft.description;
  const project = draft.project?.trim();
  if (project !== undefined && project !== todo.project) patch.project = project;
  if (draft.due && draft.due !== isoToLocalInput(todo.due_at, timezone)) {
    const due = localInputToIso(draft.due, timezone);
    if (due) patch.due_at = due;
  }
  if (draft.remind && draft.remind !== isoToLocalInput(todo.remind_at, timezone)) {
    const remind = localInputToIso(draft.remind, timezone);
    if (remind) Object.assign(patch, { remind_at: remind, reminded_at: null });
  }
  return patch;
}


const STAGES: { value: TodoStage; label: string }[] = [
  { value: "todo", label: "To do" },
  { value: "doing", label: "Doing" },
  { value: "waiting", label: "Waiting" },
];

/** The checklist. Every change saves at once. */
function StepList({ steps, onChange }: { steps: TodoStep[]; onChange: (steps: TodoStep[]) => void }) {
  const [text, setText] = useState("");
  const done = steps.filter((s) => s.done).length;
  const add = () => {
    const value = text.trim();
    if (!value) return;
    setText("");
    onChange([...steps, { text: value, done: false }]);
  };
  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="label">Steps</span>
        {steps.length > 0 && (
          <span className="num mb-1.5 text-sm text-muted">
            {done} of {steps.length}
          </span>
        )}
      </div>
      <ul className="space-y-1">
        {steps.map((step, i) => (
          <li key={`${i}-${step.text}`} className="group flex items-center rounded-2xl hover:bg-surface-2">
            <button
              type="button"
              role="checkbox"
              aria-checked={step.done}
              onClick={() => onChange(steps.map((s, n) => (n === i ? { ...s, done: !s.done } : s)))}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-3 px-2 text-left"
            >
              <span className={`grid size-6 shrink-0 place-items-center rounded-lg border-2 ${step.done ? "border-lime bg-lime text-black" : "border-muted/60 text-transparent"}`}>
                <CheckIcon width={14} height={14} strokeWidth={3.2} />
              </span>
              <span className={`min-w-0 break-words ${step.done ? "text-muted line-through" : ""}`}>{step.text}</span>
            </button>
            <button
              type="button"
              className="icon-btn opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
              aria-label={`Remove step “${step.text}”`}
              onClick={() => onChange(steps.filter((_, n) => n !== i))}
            >
              <CloseIcon width={15} height={15} />
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-1 flex items-center gap-2">
        <input
          className="field"
          aria-label="New step"
          placeholder="Add a step"
          maxLength={300}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
        />
        <button type="button" className="icon-btn bg-surface-2" aria-label="Add step" disabled={!text.trim()} onPointerDown={(e) => e.preventDefault()} onClick={add}>
          <PlusIcon width={18} height={18} />
        </button>
      </div>
    </div>
  );
}

export function TodoSheet({ todo, projects, onClose }: { todo: Todo; projects: string[]; onClose: () => void }) {
  const { timezone } = useSettings();
  const { update, remove, toggle } = useTodoActions();
  const now = useNow();
  const afterTap = useAfterTap();
  const [draft, setDraftState] = useState<Draft>({});
  const [editingDescription, setEditingDescription] = useState(false);
  const [customReminder, setCustomReminder] = useState(false);
  const [customDue, setCustomDue] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const draftRef = useRef<Draft>({});
  const setDraft = (next: Draft) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const edit = (key: keyof Draft, value: string) => setDraft({ ...draftRef.current, [key]: value });
  const drop = (...keys: (keyof Draft)[]) => {
    const next = { ...draftRef.current };
    for (const key of keys) delete next[key];
    setDraft(next);
  };

  /** Saves one typed field (or the given value). Typed text comes back if saving fails. */
  async function commit(key: keyof Draft, value = draftRef.current[key]) {
    if (value === undefined) return;
    const patch = patchFor({ [key]: value }, todo, timezone);
    drop(key);
    if (Object.keys(patch).length === 0) return;
    if (!(await update(todo.id, patch))) edit(key, value);
  }

  // Save whatever is still being typed when the sheet goes away (close button, Escape, back button).
  const removed = useRef(false);
  const latest = useRef({ todo, timezone, update });
  latest.current = { todo, timezone, update };
  useEffect(
    () => () => {
      if (removed.current) return;
      const { todo: current, timezone: zone, update: save } = latest.current;
      const patch = patchFor(draftRef.current, current, zone);
      draftRef.current = {};
      if (Object.keys(patch).length > 0) void save(current.id, patch);
    },
    [],
  );

  function commitDate(key: "due" | "remind", input: HTMLInputElement) {
    // Half-typed dates also read as "", so only a really empty field clears the value.
    const halfTyped = input.validity.badInput;
    afterTap(() => {
      if (draftRef.current[key] !== "") return void commit(key);
      drop(key);
      if (halfTyped) return;
      if (key === "due" && todo.due_at) void update(todo.id, { due_at: null });
      if (key === "remind" && todo.remind_at) void update(todo.id, { remind_at: null, reminded_at: null });
    });
  }

  function setDue(due_at: string | null) {
    drop("due");
    void update(todo.id, { due_at });
  }

  function setReminder(remind_at: string | null) {
    drop("remind");
    setCustomReminder(false);
    void update(todo.id, { remind_at, reminded_at: null });
  }

  const dueOn = (offset: number) =>
    atTime(addDays(dayKey(now, timezone), offset), END_OF_DAY.hour, END_OF_DAY.minute, timezone).toISOString();

  const { busy: uploading, upload } = useCoverUpload((thumb) => void update(todo.id, { thumb }));
  const thumb = thumbOf(todo);
  const dueDay = dayKey(todo.due_at ? new Date(todo.due_at) : now, timezone);
  const repeats = [
    { value: "", label: "Does not repeat" },
    { value: "daily", label: "Every day" },
    { value: "weekdays", label: "Every weekday" },
    { value: `weekly:${DAYS[weekday(dueDay)]}`, label: `Every ${repeatLabel(`weekly:${DAYS[weekday(dueDay)]}`)}` },
    { value: `monthly:${Number(dueDay.slice(8))}`, label: `Monthly on ${Number(dueDay.slice(8))}` },
  ];
  if (todo.repeat && !repeats.some((r) => r.value === todo.repeat)) repeats.push({ value: todo.repeat, label: repeatLabel(todo.repeat) });

  const oneLine = (key: "title" | "gist") => ({
    onBlur: () => afterTap(() => void commit(key)),
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.currentTarget.blur();
    },
  });

  const description = draft.description ?? todo.description;
  const showEditor = editingDescription || !todo.description || draft.description !== undefined;
  const done = todo.status === "done";
  const presets: { id: ReminderPreset; label: string }[] = [
    { id: "1h", label: "In an hour" },
    { id: "tonight", label: "Tonight, 9 PM" },
    { id: "tomorrow", label: "Tomorrow, 9 AM" },
  ];

  const footer = confirmDelete ? (
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 font-medium">Delete this to-do?</span>
      <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
        Keep
      </button>
      <button
        type="button"
        className="btn btn-danger-solid"
        onClick={() => {
          removed.current = true;
          onClose();
          void remove(todo.id);
        }}
      >
        Delete
      </button>
    </div>
  ) : (
    <div className="flex gap-2">
      <button
        type="button"
        className="btn btn-primary min-h-12 flex-1"
        onClick={() => {
          const patch = patchFor(draftRef.current, todo, timezone);
          setDraft({});
          if (Object.keys(patch).length > 0) void update(todo.id, patch);
          onClose();
          void toggle(todo);
        }}
      >
        <CheckIcon width={19} height={19} />
        {done ? "Reopen" : "Mark done"}
      </button>
      <button
        type="button"
        className="btn min-h-12"
        onClick={() => {
          onClose();
          setTimeout(() => askAgent(`About “${todo.title}”: `), 0);
        }}
      >
        <SparkIcon width={18} height={18} /> Help me
      </button>
      <button type="button" className="btn btn-danger min-h-12 w-12 px-0" aria-label="Delete" onClick={() => setConfirmDelete(true)}>
        <TrashIcon width={19} height={19} />
      </button>
    </div>
  );

  return (
    <Sheet label={todo.title} bare onClose={onClose} width="68rem">
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden"
        onPaste={(event) => {
          const file = pastedImage(event);
          if (!file) return;
          event.preventDefault();
          void upload(file);
        }}
      >
        <div
          className="pic flex min-h-80 shrink-0 flex-col justify-end shadow-none! md:min-h-[36rem] md:w-[42%]"
          style={tintStyle(tintOf(thumb))}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes("Files")) event.preventDefault();
          }}
          onDrop={(event) => {
            event.preventDefault();
            void upload(event.dataTransfer.files[0]);
          }}
        >
          <Thumb thumb={thumb} clear="bottom" className="sheet-thumb" />
          <div className="absolute top-3 left-3 z-10">
            <Menu
              label="Change picture"
              align="start"
              width="w-80"
              triggerClass="pic-btn px-3.5"
              trigger={
                <>
                  <ImageIcon width={18} height={18} /> Picture
                </>
              }
            >
              {(shut) => (
                <CoverPicker
                  todo={todo}
                  busy={uploading}
                  onUpload={(file) => void upload(file)}
                  onPick={(next) => {
                    void update(todo.id, { thumb: next });
                    shut();
                  }}
                />
              )}
            </Menu>
          </div>
          <button type="button" className="pic-btn absolute! top-3 right-3 z-10 w-11 px-0 md:hidden" aria-label="Close" onClick={onClose}>
            <CloseIcon width={19} height={19} />
          </button>
          <div className="space-y-1 p-4 md:p-6">
            <textarea
              className="w-full resize-none rounded-2xl bg-transparent px-2 py-1 text-[1.75rem]! leading-tight font-medium text-white outline-none [field-sizing:content] hover:bg-white/10 focus:bg-black/40"
              aria-label="Title"
              rows={1}
              maxLength={500}
              value={draft.title ?? todo.title}
              onChange={(event) => edit("title", event.target.value.replace(/\n/g, " "))}
              {...oneLine("title")}
            />
            <textarea
              className="w-full resize-none rounded-2xl bg-transparent px-2 py-1 text-lg! leading-snug text-white/90 outline-none [field-sizing:content] placeholder:text-white/75 hover:bg-white/10 focus:bg-black/40"
              aria-label="Why, in one line"
              placeholder={gistOf(todo) || "Why? One line to recall it later"}
              rows={1}
              maxLength={160}
              value={draft.gist ?? todo.gist ?? ""}
              onChange={(event) => edit("gist", event.target.value.replace(/\n/g, " "))}
              {...oneLine("gist")}
            />
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col md:min-h-0">
          <div className="hidden shrink-0 justify-end p-2 pb-0 md:flex">
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-6 p-5 md:overflow-y-auto md:overscroll-contain md:px-7 md:pt-0">
            {!done && <Segmented label="Stage" value={todo.stage ?? "todo"} options={STAGES} onChange={(stage) => void update(todo.id, { stage })} />}

            <div>
              <div className="flex items-end justify-between">
                <span className="label">Details</span>
                {!showEditor && (
                  <button type="button" className="btn btn-quiet -mt-2 px-3 text-accent!" onClick={() => setEditingDescription(true)}>
                    Edit
                  </button>
                )}
              </div>
              {showEditor ? (
                <textarea
                  className="field min-h-28 rounded-3xl leading-relaxed [field-sizing:content]"
                  aria-label="Details"
                  placeholder="Names, links, where it came from…"
                  rows={4}
                  autoFocus={editingDescription}
                  value={description}
                  onFocus={() => setEditingDescription(true)}
                  onChange={(event) => edit("description", event.target.value)}
                  onBlur={(event) => {
                    const editor = event.target;
                    afterTap(() => {
                      // Focus came straight back: keep editing.
                      if (document.activeElement === editor) return;
                      setEditingDescription(false);
                      void commit("description");
                    });
                  }}
                />
              ) : (
                <div className="tile rounded-3xl px-4 py-3" onDoubleClick={() => setEditingDescription(true)}>
                  <Markdown>{todo.description}</Markdown>
                </div>
              )}
            </div>

            <StepList steps={todo.steps ?? []} onChange={(steps) => void update(todo.id, { steps })} />

            <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2">
              <div>
                <span className="label">Due</span>
                <Menu label="When it is due" triggerClass="field when-field" align="start" width="w-64" trigger={
                  <>
                    <CalendarIcon width={17} height={17} className={todo.due_at ? "text-accent" : "text-muted"} />
                    <span className={`flex-1 truncate text-left ${todo.due_at ? "" : "text-muted"}`}>{todo.due_at ? formatWhen(todo.due_at, timezone, now) : "No date"}</span>
                    <ChevronIcon width={15} height={15} className="rotate-90 text-muted" />
                  </>
                }>
                  {(close) => (
                    <>
                      {([["Today", 0], ["Tomorrow", 1], ["In a week", 7]] as const).map(([label, days]) => (
                        <MenuItem key={label} onClick={() => { close(); setDue(dueOn(days)); }}>{label}</MenuItem>
                      ))}
                      <MenuItem onClick={() => { close(); setCustomDue(true); }}>Pick a day and time</MenuItem>
                      {todo.due_at && <MenuItem onClick={() => { close(); setDue(null); }}>No date</MenuItem>}
                    </>
                  )}
                </Menu>
                {customDue && (
                  <input
                    id="todo-due"
                    type="datetime-local"
                    className="field mt-2"
                    aria-label="Due date and time"
                    autoFocus
                    value={draft.due ?? isoToLocalInput(todo.due_at, timezone)}
                    onChange={(event) => edit("due", event.target.value)}
                    onBlur={(event) => { commitDate("due", event.target); setCustomDue(false); }}
                  />
                )}
              </div>

              <div>
                <span className="label">Remind me</span>
                <Menu label="When to remind you" triggerClass="field when-field" align="start" width="w-64" trigger={
                  <>
                    <BellIcon width={17} height={17} className={todo.remind_at ? "text-accent" : "text-muted"} />
                    <span className={`flex-1 truncate text-left ${todo.remind_at ? "" : "text-muted"}`}>{todo.remind_at ? formatWhen(todo.remind_at, timezone, now) : "No reminder"}</span>
                    {todo.reminded_at && <span className="chip">sent</span>}
                    <ChevronIcon width={15} height={15} className="rotate-90 text-muted" />
                  </>
                }>
                  {(close) => (
                    <>
                      {presets.map((preset) => (
                        <MenuItem key={preset.id} disabled={!reminderPreset(preset.id, now, timezone)} onClick={() => {
                          close();
                          // Worked out again on tap so "In an hour" counts from now.
                          setReminder(reminderPreset(preset.id, new Date(), timezone));
                        }}>{preset.label}</MenuItem>
                      ))}
                      <MenuItem onClick={() => { close(); setCustomReminder(true); }}>Pick a day and time</MenuItem>
                      {todo.remind_at && <MenuItem onClick={() => { close(); setReminder(null); }}>No reminder</MenuItem>}
                    </>
                  )}
                </Menu>
                {customReminder && (
                  <input
                    type="datetime-local"
                    className="field mt-2"
                    aria-label="Reminder date and time"
                    autoFocus
                    value={draft.remind ?? isoToLocalInput(todo.remind_at, timezone)}
                    onChange={(event) => edit("remind", event.target.value)}
                    onBlur={(event) => commitDate("remind", event.target)}
                  />
                )}
              </div>

              <div>
                <span className="label">Repeat</span>
                <Picker label="Repeat" align="start" className="w-full" value={todo.repeat ?? ""} options={repeats} onChange={(repeat) => void update(todo.id, { repeat: repeat || null })} />
              </div>

              <div>
                <span className="label">Project</span>
                <ProjectCombobox
                  value={draft.project ?? todo.project}
                  projects={projects}
                  onChange={(value) => edit("project", value)}
                  onCommit={(value) => void commit("project", value)}
                />
              </div>
            </div>

            <div>
              <span className="label">Priority</span>
              <Segmented
                label="Priority"
                value={String(todo.priority)}
                options={PRIORITY_LABELS.map((label, i) => ({ value: String(i), label }))}
                onChange={(value) => void update(todo.id, { priority: Number(value) as Todo["priority"] })}
              />
            </div>

            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
              <span>{todo.source === "me" ? "Added by you" : `Added by ${todo.source === "job" ? "a check" : todo.source}`}</span>
              <span>{formatWhen(todo.created_at, timezone, now)}</span>
              {todo.done_at && <span>Done {formatWhen(todo.done_at, timezone, now)}</span>}
              <span>Times are in {timezone.replace(/_/g, " ")}</span>
            </p>
          </div>
          <div className="sticky bottom-0 shrink-0 border-t border-line bg-solid px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:px-7">{footer}</div>
        </div>
      </div>
    </Sheet>
  );
}
