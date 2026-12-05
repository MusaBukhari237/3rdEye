import { addDays, at, Bar, Button, clock, dayName, dayOf, daysBetween, Empty, ExamplesNote, Gap, Icon, IconButton, minuteOf, monthName, page, Problem, Segmented, server, setExamples, Sheet, showingExamples, te, useData, useDo, useKept, weekday } from "@thirdeye/tool-ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Calendar, Event, EventInput, Methods } from "../types.ts";
import { demo } from "./demo.ts";
import { Connect } from "./connect.tsx";

const call = server<Methods>(demo);
const DAY = 1440;
const SNAP = 15;
type View = "day" | "week" | "list";
const setting = (key: string, start: string) => String(te.environment?.settings[key] || start);
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

interface Placed { event: Event; top: number; end: number; lane: number; lanes: number }
/** Events of one day, side by side where they overlap. */
function place(events: Event[], day: string): Placed[] {
  const list = events
    .filter((event) => !event.all_day)
    .map((event) => ({ event, top: dayOf(event.start) < day ? 0 : minuteOf(event.start), end: dayOf(event.end) > day ? DAY : minuteOf(event.end), lane: 0, lanes: 1 }))
    .map((item) => ({ ...item, end: Math.max(item.end, item.top + 25) }))
    .sort((a, b) => a.top - b.top || b.end - a.end);
  let group: Placed[] = [];
  let edge = -1;
  const close = () => {
    const lanes = Math.max(0, ...group.map((item) => item.lane)) + 1;
    for (const item of group) item.lanes = lanes;
    group = [];
  };
  for (const item of list) {
    if (item.top >= edge) close();
    item.lane = 0;
    while (group.some((other) => other.lane === item.lane && other.end > item.top)) item.lane++;
    group.push(item);
    edge = Math.max(edge, item.end);
  }
  close();
  return list;
}
/** An event ends before its end: midnight belongs to the day that is over. */
const onDay = (event: Event, day: string) => dayOf(event.start) <= day && (dayOf(event.start) === day || dayOf(new Date(Date.parse(event.end) - 1)) >= day);

function Grid({ days, events, onOpen, onNew }: { days: string[]; events: Event[]; onOpen: (event: Event) => void; onNew: (input: EventInput) => void }) {
  const [now, setNow] = useState(new Date());
  const [drag, setDrag] = useState<{ day: string; from: number; to: number } | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const from = minutes(setting("from", "09:00"));
  const to = minutes(setting("to", "18:00"));
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useLayoutEffect(() => {
    const box = scroll.current!;
    box.scrollTop = (Math.max(0, Math.min(from, days.includes(dayOf()) ? minuteOf(new Date()) - 60 : from) - 30) / DAY) * box.scrollHeight;
  }, [days[0], days.length]);
  const minuteAt = (event: PointerEvent, column: HTMLElement) => {
    const box = column.getBoundingClientRect();
    return Math.max(0, Math.min(DAY, ((event.clientY - box.top) / box.height) * DAY));
  };
  const whole = events.filter((event) => event.all_day);
  return (
    <section class="te-card cal" style={{ "--days": days.length }}>
      <div class="cal-heads">
        <span />
        {days.map((day) => (
          <div key={day} data-today={day === dayOf()}>
            <small>{weekday(day)}</small>
            <b>{Number(day.slice(8))}</b>
            {whole.filter((event) => onDay(event, day)).map((event) => <button key={event.id} type="button" class="cal-whole" style={{ "--c": event.color }} onClick={() => onOpen(event)}>{event.todo_id && <Icon name="todos" size={13} />}<span class="te-clip">{event.title}</span></button>)}
          </div>
        ))}
      </div>
      <div ref={scroll} class="cal-scroll">
        <div class="cal-body">
          <div class="cal-hours" aria-hidden="true">{Array.from({ length: 23 }, (_, i) => <span key={i} style={{ top: `${((i + 1) / 24) * 100}%` }}>{clock(at(days[0]!, (i + 1) * 60)).replace(":00", "")}</span>)}</div>
          {days.map((day) => (
            <div
              key={day}
              class="cal-day"
              style={{ "--from": from / DAY, "--to": to / DAY }}
              onPointerDown={(event) => {
                if (event.target !== event.currentTarget || event.button || event.pointerType === "touch") return;
                event.currentTarget.setPointerCapture(event.pointerId);
                const start = Math.floor(minuteAt(event, event.currentTarget) / SNAP) * SNAP;
                setDrag({ day, from: start, to: start + SNAP });
              }}
              onPointerMove={(event) => {
                if (drag?.day !== day) return;
                const next = Math.ceil(minuteAt(event, event.currentTarget) / SNAP) * SNAP;
                if (next !== drag.to) setDrag({ ...drag, to: next });
              }}
              onPointerUp={() => {
                if (!drag) return;
                const start = Math.min(drag.from, drag.to);
                const end = Math.max(drag.from, drag.to);
                setDrag(null);
                onNew({ title: "", start: at(day, start).toISOString(), end: at(day, end - start <= SNAP ? start + 60 : end).toISOString() });
              }}
              onPointerCancel={() => setDrag(null)}
            >
              {place(events.filter((event) => onDay(event, day)), day).map(({ event, top, end, lane, lanes }) => (
                <button
                  key={event.id}
                  type="button"
                  class="cal-event"
                  data-short={end - top < 45}
                  data-narrow={lanes > 1}
                  title={`${event.title}, ${clock(event.start)}`}
                  data-past={Date.parse(event.end) < now.getTime()}
                  style={{ "--c": event.color, top: `${(top / DAY) * 100}%`, height: `${((end - top) / DAY) * 100}%`, left: `${(lane / lanes) * 100}%`, width: `${100 / lanes}%` }}
                  onClick={() => onOpen(event)}
                >
                  <b>{event.title}</b>
                  {/* Short or squeezed: the title gets all the room; the time is in the grid and on hover. */}
                  {end - top >= 45 && lanes === 1 && <span>{clock(event.start)}{event.place ? `, ${event.place}` : ""}</span>}
                </button>
              ))}
              {drag?.day === day && <i class="cal-drag" style={{ top: `${(Math.min(drag.from, drag.to) / DAY) * 100}%`, height: `${(Math.abs(drag.to - drag.from) / DAY) * 100}%` }} />}
              {day === dayOf(now) && <i class="cal-now" style={{ top: `${(minuteOf(now) / DAY) * 100}%` }} />}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function List({ events, days, onOpen }: { events: Event[]; days: string[]; onOpen: (event: Event) => void }) {
  return (
    <div class="te-stack cal-list">
      {days.map((day) => {
        const list = events.filter((event) => onDay(event, day)).sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.start.localeCompare(b.start));
        if (!list.length) return null;
        return (
          <section key={day} class="te-card te-rise">
            <h3>{dayName(day, true)} <small>{daysBetween(dayOf(), day) > 1 ? "" : weekday(day, "long")}</small></h3>
            {list.map((event) => <button key={event.id} type="button" class="te-item" onClick={() => onOpen(event)}><i style={{ "--c": event.color }} /><time>{event.all_day ? "All day" : clock(event.start)}</time><div><b>{event.title}</b>{(event.ready || event.place) && <p>{event.ready || event.place}</p>}</div></button>)}
          </section>
        );
      })}
    </div>
  );
}

/** The next thing, big, with what to have ready. */
function Next({ events, onOpen }: { events: Event[]; onOpen: (event: Event) => void }) {
  const next = events.filter((event) => !event.all_day && Date.parse(event.end) > Date.now()).sort((a, b) => a.start.localeCompare(b.start))[0];
  const todos = events.filter((event) => event.todo_id && dayOf(event.start) <= dayOf());
  if (!next && !todos.length) return <section class="te-card cal-calm"><Icon name="sun" size={30} /><p>Nothing else planned.</p></section>;
  return (
    <>
      {next && (
        <section class="te-hero cal-next" style={{ "--a": "#c8174f", "--turn": 45 }}>
          <p>{Date.parse(next.start) <= Date.now() ? "Now" : `${dayName(dayOf(next.start))} at ${clock(next.start)}`}</p>
          <h2>{next.title}</h2>
          {next.ready && <p>{next.ready}</p>}
          <div class="te-row">
            {next.join && <a class="te-btn te-btn-primary" href={next.join} target="_blank" rel="noreferrer">Join</a>}
            <Button kind="pic" onClick={() => onOpen(next)}>More</Button>
          </div>
        </section>
      )}
      {todos.length > 0 && <section class="te-card cal-todos"><h3>To do today</h3>{todos.map((event) => <button key={event.id} type="button" class="te-item" onClick={() => void te.open(`/todos?id=${encodeURIComponent(event.todo_id)}`)}><Icon name="todos" size={18} /><div><b>{event.title}</b></div></button>)}</section>}
    </>
  );
}

const local = (moment: string) => {
  const minute = minuteOf(moment);
  return { day: dayOf(moment), time: `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}` };
};
function Editor({ event, onClose, onSaved }: { event: Event | EventInput; onClose: () => void; onSaved: () => void }) {
  const old = "id" in event ? event : null;
  const [title, setTitle] = useState(event.title);
  const [day, setDay] = useState(local(event.start).day);
  const [from, setFrom] = useState(local(event.start).time);
  const [to, setTo] = useState(local(event.end).time);
  const [place_, setPlace] = useState(event.place ?? "");
  const [notes, setNotes] = useState(event.notes ?? "");
  const { busy, run } = useDo();
  async function save(submit: globalThis.Event) {
    submit.preventDefault();
    const start = at(day, minutes(from));
    const end = at(minutes(to) <= minutes(from) ? addDays(day, 1) : day, minutes(to));
    const input = { title: title.trim(), start: start.toISOString(), end: end.toISOString(), place: place_, notes };
    if (await run("save", () => (old ? call("update", { id: old.id, ...input }) : call("add", input)), "It wasn't saved.")) onSaved();
  }
  return (
    <Sheet label={old ? "Change it" : "New"} onClose={onClose}>
      <form class="cal-form" onSubmit={save}>
        <label class="cal-wide">What<input class="te-field" autoFocus required value={title} onInput={(e) => setTitle(e.currentTarget.value)} /></label>
        <label class="cal-wide">Day<input class="te-field" type="date" required value={day} onInput={(e) => setDay(e.currentTarget.value)} /></label>
        <label>From<input class="te-field" type="time" required value={from} onInput={(e) => setFrom(e.currentTarget.value)} /></label>
        <label>To<input class="te-field" type="time" required value={to} onInput={(e) => setTo(e.currentTarget.value)} /></label>
        <label class="cal-wide">Where<input class="te-field" value={place_} onInput={(e) => setPlace(e.currentTarget.value)} /></label>
        <label class="cal-wide">Notes<textarea class="te-field" rows={3} value={notes} onInput={(e) => setNotes(e.currentTarget.value)} /></label>
        <footer class="cal-wide te-row">
          {old && <Button kind="danger" onClick={() => void run("remove", async () => { const gone = await call("remove", { id: old.id }); onSaved(); void te.toast(`${gone.title} removed`, { undo: () => void call("add", gone).then(onSaved) }); })}>Remove</Button>}
          <Gap />
          <Button type="submit" kind="primary" busy={busy === "save"}>Save</Button>
        </footer>
      </form>
    </Sheet>
  );
}
function Details({ event, calendar, onClose }: { event: Event; calendar?: Calendar; onClose: () => void }) {
  return (
    <Sheet label={event.title} onClose={onClose} foot={<><Button icon="chat" onClick={() => void te.chat.open({ text: `About “${event.title}” on ${dayOf(event.start)} at ${clock(event.start)}: ` }).then(onClose)}>Ask about it</Button>{event.join && <a class="te-btn te-btn-primary" href={event.join} target="_blank" rel="noreferrer">Join</a>}</>}>
      <p class="cal-when">{dayName(dayOf(event.start), true)}{event.all_day ? ", all day" : `, ${clock(event.start)} to ${clock(event.end)}`}</p>
      {event.ready && <p class="te-tile cal-ready"><Icon name="spark" size={18} /> {event.ready}</p>}
      {event.place && <p><span class="te-muted">Where</span> {event.place}</p>}
      {event.people.length > 0 && <p><span class="te-muted">With</span> {event.people.join(", ")}</p>}
      {event.notes && <p class="cal-notes">{event.notes}</p>}
      {calendar && <p class="te-muted te-small">From {calendar.name}. Change it there.</p>}
    </Sheet>
  );
}

function App() {
  const [view, setView] = useKept<View>("view", innerWidth < 760 ? "list" : "week");
  const [day, setDay] = useState(dayOf());
  const [open, setOpen] = useState<Event | EventInput | null>(null);
  const [connecting, setConnecting] = useState(false);
  const monday = setting("monday", "true") === "true";
  const days = useMemo(() => {
    if (view === "day") return [day];
    if (view === "list") return Array.from({ length: 30 }, (_, i) => addDays(day, i));
    const at = new Date(`${day}T12:00:00Z`).getUTCDay();
    const first = addDays(day, -(monday ? (at + 6) % 7 : at));
    return Array.from({ length: 7 }, (_, i) => addDays(first, i));
  }, [view, day, monday]);
  const calendars = useData(() => call("calendars"), [], { events: true });
  const { data, error, load } = useData(() => call("events", { from: days[0]!, to: days.at(-1)! }), [days[0], days.length], { events: true });
  const ahead = useData(() => call("events", { from: dayOf(), to: addDays(dayOf(), 2) }), [], { events: true });
  useEffect(() => te.visible((data ?? []).slice(0, 40).map((event) => ({ kind: "item", id: event.id, title: `${event.title}, ${event.start}` }))), [data]);
  const reload = () => { setOpen(null); void load(); void ahead.load(); };
  const step = { day: 1, week: 7, list: 30 }[view];
  const blank = (): EventInput => {
    const hour = Math.min(22, Math.floor(minuteOf(new Date()) / 60) + 1);
    return { title: "", start: at(view === "day" ? day : dayOf(), hour * 60).toISOString(), end: at(view === "day" ? day : dayOf(), hour * 60 + 60).toISOString() };
  };
  return (
    <main class="te-page cal-page">
      <Bar>
        <Segmented label="Show" value={view} onChange={setView} options={[{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "list", label: "List" }]} />
        <div class="te-float cal-step">
          <IconButton name="back" label="Earlier" onClick={() => setDay(addDays(day, -step))} />
          <button type="button" onClick={() => setDay(dayOf())}>{days.includes(dayOf()) ? (view === "day" ? "Today" : monthName(day)) : view === "day" ? dayName(day, true) : monthName(days[0]!)}</button>
          <IconButton name="next" label="Later" onClick={() => setDay(addDays(day, step))} />
        </div>
        <Gap />
        <Button kind="float" icon="calendar" onClick={() => setConnecting(true)}><span class="te-wide">Calendars</span></Button>
        <Button kind="primary" icon="add" class="cal-add" onClick={() => setOpen(blank())}>Add</Button>
      </Bar>
      {showingExamples() && <ExamplesNote onConnect={() => void setExamples(false).then(() => location.reload())} />}
      {calendars.data?.filter((item) => item.problem).map((item) => <div key={item.id} class="te-note" role="alert"><span><b>{item.name}</b>: {item.problem}</span><Button onClick={() => setConnecting(true)}>Fix it</Button></div>)}
      {error ? (
        <Problem text={error} onRetry={() => void load()} />
      ) : view === "list" ? (
        data && !data.length ? <Empty icon="calendar" title="Nothing planned"><Button kind="primary" onClick={() => setConnecting(true)}>Connect a calendar</Button></Empty> : <List events={data ?? []} days={days} onOpen={setOpen} />
      ) : (
        <div class="cal-two">
          <Grid days={days} events={data ?? []} onOpen={setOpen} onNew={setOpen} />
          <aside class="te-col"><Next events={ahead.data ?? []} onOpen={setOpen} /></aside>
        </div>
      )}
      {open && ("id" in open && !open.mine ? <Details event={open} calendar={calendars.data?.find((item) => item.id === open.calendar_id)} onClose={() => setOpen(null)} /> : <Editor event={open} onClose={() => setOpen(null)} onSaved={reload} />)}
      {connecting && <Sheet label="Your calendars" onClose={() => { setConnecting(false); void load(); }}><Connect call={call} /></Sheet>}
    </main>
  );
}

page(App);
