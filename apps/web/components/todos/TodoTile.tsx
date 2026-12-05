"use client";

import type { Todo } from "@thirdeye/contract";
import { type MouseEvent, type PointerEvent, useEffect, useRef } from "react";
import { BoardIcon, CheckIcon, DotsIcon } from "@/components/icons";
import { Menu, MenuItem } from "@/components/Menu";
import { Thumb, tintOf, tintStyle } from "@/components/Thumb";
import { thumbOf, gistOf } from "@/lib/cover";
import { isPending } from "@/lib/hooks";
import { whenGroup } from "@/lib/stats";
import { Steps, Tick, When } from "./TodoPic";
import { TodoOrigin } from "./TodoOrigin";
import type { TodoGroup, View } from "./organise";

export const TODO_DRAG = "text/thirdeye-todo";

function shape(todo: Todo, first: boolean, now: Date, zone: string) {
  if (todo.status === "done") return "";
  if (first) return "@2xl:col-span-2 row-span-2";
  const due = whenGroup(todo, now, zone);
  const urgent = due === "overdue" || due === "today";
  if (todo.priority === 3 || urgent && todo.priority === 2) return "row-span-2";
  if (todo.stage === "doing" || urgent || todo.priority === 2) return "@2xl:col-span-2";
  return "";
}

export function TodoTile({ todo, now, timezone, view, first, checked, selecting, groups, at, onAct, onToggle, onMove }: {
  todo: Todo; now: Date; timezone: string; view: View; first: boolean; checked: boolean; selecting: boolean;
  groups: TodoGroup[]; at: string;
  onAct: (todo: Todo, select: boolean, range: boolean) => void;
  onToggle: (todo: Todo) => void;
  onMove: (todo: Todo, group: TodoGroup) => void;
}) {
  const pending = isPending(todo);
  const thumb = thumbOf(todo);
  const gist = gistOf(todo);
  const done = todo.status === "done";
  const bento = view === "bento";
  const board = view === "board";
  const list = view === "list";
  const moves = board ? groups.filter((column) => column.id !== at && column.move) : [];
  const hold = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const held = useRef(false);
  const stop = () => { if (hold.current) clearTimeout(hold.current.timer); hold.current = null; };
  useEffect(() => stop, []);
  function start(event: PointerEvent<HTMLButtonElement>) {
    held.current = false;
    if (event.pointerType === "mouse" || event.button !== 0 || pending) return;
    hold.current = { x: event.clientX, y: event.clientY, timer: setTimeout(() => { held.current = true; onAct(todo, true, false); }, 520) };
  }
  function activate(event: MouseEvent<HTMLButtonElement>) {
    if (held.current) { held.current = false; return; }
    onAct(todo, selecting || event.ctrlKey || event.metaKey || event.shiftKey, event.shiftKey);
  }
  return <li data-todo-id={todo.id} draggable={board && !pending && !selecting} onDragStart={(event) => {
    event.dataTransfer.setData(TODO_DRAG, todo.id);
    event.dataTransfer.effectAllowed = "move";
  }}
    className={"relative min-w-0 isolate " + (bento
      ? "pic pic-lift todo-tile flex min-h-0 flex-col justify-end rounded-[1.75rem] " + shape(todo, first, now, timezone)
      : board ? "tile group/card rounded-[1.25rem] bg-solid/70!" : "flex min-h-18 items-center gap-2 rounded-2xl px-1.5 hover:bg-surface-2")
      + (checked ? " ring-2 ring-accent ring-inset" : "") + (done && bento ? " opacity-75 saturate-50" : "")}
    style={bento ? tintStyle(tintOf(thumb)) : undefined}>
    {bento ? <Thumb thumb={thumb} clear="auto" /> : <div className={"relative isolate shrink-0 overflow-hidden bg-surface-2 " + (board ? "h-28 rounded-t-[1.2rem]" : "size-13 rounded-2xl")}>
      <Thumb thumb={thumb} />
    </div>}
    <button type="button" disabled={pending} aria-label={(selecting ? "Select " : "Open ") + todo.title} aria-pressed={selecting ? checked : undefined}
      className="absolute inset-0 z-1 rounded-[inherit]" onClick={activate}
      onPointerDown={start} onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
      onPointerMove={(event) => { if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 8) stop(); }}
      onContextMenu={(event) => { if (hold.current || held.current) event.preventDefault(); }} />
    {selecting
      ? <span className={"pointer-events-none z-2 grid size-9 shrink-0 place-items-center rounded-full border-2 text-accent " + (list ? "order-first" : "absolute top-2 right-2")}>{checked && <CheckIcon width={18} height={18} />}</span>
      : <Tick todo={todo} onToggle={onToggle} onPicture={!list} className={list ? "relative z-2 order-first" : "absolute! top-1 right-1 z-2"} />}
    <div className={"pointer-events-none relative z-2 min-w-0 " + (list ? "flex-1 py-2" : bento ? "todo-words p-4" : "p-3 pr-10")}>
      <p className={"line-clamp-2 leading-snug text-balance " + (bento ? (first ? "text-2xl leading-tight tracking-tight @2xl:text-4xl " : "text-lg ") : "") + (done ? "line-through" : "font-medium")}>{todo.title}</p>
      {gist && !done && <p className={"line-clamp-2 text-sm " + (bento ? "text-white/85" : "text-muted")}>{gist}</p>}
      <div className={"mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs " + (bento ? "text-white/90" : "text-muted")}>
        <When todo={todo} timezone={timezone} now={now} onPicture={bento} />
        {todo.project && <span className="max-w-36 truncate">{todo.project}</span>}<Steps todo={todo} />
      </div>
      {todo.origin && <TodoOrigin origin={todo.origin} />}
    </div>
    {!selecting && moves.length > 0 && <div className="absolute bottom-1 right-1 z-3">
      <Menu label={"Move " + todo.title} trigger={<DotsIcon width={18} height={18} />} width="w-52">
        {(close) => moves.map((column) => <MenuItem key={column.id} onClick={() => { close(); onMove(todo, column); }}><BoardIcon width={16} height={16} /> {column.label}</MenuItem>)}
      </Menu>
    </div>}
  </li>;
}

