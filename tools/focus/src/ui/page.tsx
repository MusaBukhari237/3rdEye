import { ago, Button, dayOf, ExamplesNote, hours, Icon, Loading, page, Problem, server, setExamples, showingExamples, te, useData, useDo, weekday } from "@thirdeye/tool-ui";
import type { Todo } from "@thirdeye/tool-sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Methods, Run, State } from "../types.ts";
import { demo } from "./demo.ts";
import { clockText, useLeft } from "./timer.ts";

const call = server<Methods>(demo);
const LENGTHS = [15, 25, 50, 90];

function Ring({ part, children }: { part: number; children: ComponentChildren }) {
  return (
    <div class="fo-ring">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#4be1ff" /><stop offset="0.55" stop-color="#4b7bff" /><stop offset="1" stop-color="#9a5bff" /></linearGradient>
        </defs>
        <circle cx="100" cy="100" r="92" class="fo-track" />
        <circle cx="100" cy="100" r="92" class="fo-left" pathLength="1" stroke-dasharray="1" stroke-dashoffset={1 - part} transform="rotate(-90 100 100)" />
      </svg>
      <div>{children}</div>
    </div>
  );
}

function Running({ run, onChange }: { run: Run; onChange: () => void }) {
  const left = useLeft(run);
  const { busy, run: act } = useDo();
  const over = left <= 0;
  const stop = (finished: boolean) => act("stop", async () => {
    await call("stop", { finished });
    if (finished && run.todo_id && (await te.confirm({ title: `Is “${run.title}” done?`, yes: "Yes, done" }))) await te.todos.update(run.todo_id, { status: "done" });
    onChange();
  });
  useEffect(() => void te.status(over ? "Time is up" : `${clockText(left)} left`), [Math.ceil(left / 60_000), over]);
  return (
    <section class="fo-now" data-paused={!!run.paused_at}>
      <Ring part={Math.max(0, Math.min(1, left / (run.minutes * 60_000)))}>
        <time class="fo-clock">{clockText(left)}</time>
        <p>{over ? "Time is up. Well done." : run.title || "Focus"}</p>
      </Ring>
      <div class="te-row fo-actions">
        {!over && <Button kind="float" icon={run.paused_at ? "play" : "pause"} busy={busy === "pause"} onClick={() => void act("pause", () => call(run.paused_at ? "resume" : "pause").then(onChange))}>{run.paused_at ? "Go on" : "Pause"}</Button>}
        <Button kind="primary" icon="check" busy={busy === "stop"} onClick={() => void stop(true)}>I&apos;m done</Button>
        {!over && <Button kind="float" onClick={() => void stop(false)}>Stop</Button>}
      </div>
    </section>
  );
}

function Start({ state, onChange, children }: { state: State; onChange: () => void; children: ComponentChildren }) {
  const [minutes, setMinutes] = useState(state.last_minutes || Number(te.environment?.settings.minutes ?? 25));
  const [title, setTitle] = useState("");
  const [todo, setTodo] = useState<Todo | null>(null);
  const todos = useData(() => te.todos.list({ status: "open" }));
  const { busy, run } = useDo();
  const order = [...(todos.data ?? [])].sort((a, b) => (a.due_at ?? "9").localeCompare(b.due_at ?? "9")).slice(0, 5);
  const begin = () => run("start", () => call("start", { minutes, title: todo?.title ?? title.trim(), ...(todo ? { todo_id: todo.id } : {}) }).then(onChange), "It didn't start.");
  return (
    <>
    <section class="fo-start">
      <Ring part={minutes / 90}>
        <button type="button" class="fo-go" disabled={!!busy} onClick={() => void begin()} aria-label={`Start ${minutes} minutes`}>
          <span class="fo-clock">{minutes}</span>
          <span><Icon name="play" size={18} /> Start</span>
        </button>
      </Ring>
      <div class="te-seg te-float fo-lengths" role="group" aria-label="Minutes">
        {LENGTHS.map((value) => <button key={value} type="button" aria-pressed={minutes === value} onClick={() => setMinutes(value)}>{value}</button>)}
      </div>
    </section>
    <aside class="te-col">
      <section class="te-card fo-what">
        <h2>On what?</h2>
        <input class="te-field" placeholder="Anything" aria-label="What you will do" value={todo ? todo.title : title} onInput={(event) => { setTodo(null); setTitle(event.currentTarget.value); }} onKeyDown={(event) => event.key === "Enter" && void begin()} />
        <div class="fo-todos">
          {order.map((item) => <button key={item.id} type="button" class="te-btn" aria-pressed={todo?.id === item.id} onClick={() => setTodo(todo?.id === item.id ? null : item)}>{item.title}</button>)}
        </div>
      </section>
      {children}
    </aside>
    </>
  );
}

function App() {
  const { data: state, error, load } = useData(() => call("state"), [], { state: (next: State) => next });
  useEffect(() => { if (state && !state.run) void te.status(state.today ? `${hours(state.today)} today` : "Ready when you are"); }, [state]);
  if (error) return <main class="te-page"><Problem text={error} onRetry={() => void load()} /></main>;
  if (!state) return <main class="te-page"><Loading rows={1} /></main>;
  const top = Math.max(60, ...state.week.map((day) => day.minutes));
  return (
    <main class="te-page fo" data-run={!!state.run}>
      {showingExamples() && <ExamplesNote onConnect={() => void setExamples(false).then(() => location.reload())} />}
      {state.run ? (
        <Running run={state.run} onChange={() => void load()} />
      ) : (
        <Start state={state} onChange={() => void load()}>
          <section class="te-card fo-week">
            <header><h2>{hours(state.today)} <small>today</small></h2>{state.streak > 1 && <span class="te-tag te-warm"><Icon name="flame" size={14} /> {state.streak} days in a row</span>}</header>
            <div>
              {state.week.map((day) => (
                <figure key={day.day} data-now={day.day === dayOf()} title={hours(day.minutes)}><i style={{ "--p": day.minutes / top }} /><figcaption>{weekday(day.day).slice(0, 2)}</figcaption></figure>
              ))}
            </div>
          </section>
          {state.recent.length > 0 && (
            <section class="te-card fo-recent">
              <h2>Lately</h2>
              {state.recent.slice(0, 3).map((item) => <div key={item.id} class="te-item"><Icon name={item.finished ? "check" : "pause"} size={18} /><div><b>{item.title || "Focus"}</b></div><span class="te-muted te-small">{hours(item.minutes)}, {ago(item.at)}</span></div>)}
            </section>
          )}
        </Start>
      )}
    </main>
  );
}

page(App);
