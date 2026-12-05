import { ago, Bar, Button, count, Empty, ExamplesNote, Gap, Icon, Loading, Logo, Md, page, Problem, Segmented, server, setExamples, Sheet, showingExamples, Spin, Switch, te, useData, useDo, useKept, when } from "@thirdeye/tool-ui";
import { useEffect, useState } from "preact/hooks";
import type { App as Source, End, Ends, Methods } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);
const WHY: Record<End["why"], { label: string; many: string; tone: string }> = {
  asks: { label: "Asks you something", many: "ask you something", tone: "hot" },
  unread: { label: "Done, not read", many: "done, not read", tone: "cool" },
  stopped: { label: "Stopped halfway", many: "stopped halfway", tone: "warm" },
  plan: { label: "Next steps left", many: "have steps left", tone: "good" },
};

function Card({ end, index, onOpen, onSet }: { end: End; index: number; onOpen: () => void; onSet: (state: End["state"]) => void }) {
  return (
    <article class="te-card te-rise end" data-big={end.weight === 3} style={{ "--i": index }}>
      <button type="button" class="end-open" onClick={onOpen}>
        <span class="te-row">
          <Logo name={end.app} size={2.5} />
          <span class="te-clip end-where">{end.project || end.title}{end.computer && <small> · on {end.computer}</small>}</span>
          <time dateTime={end.at}>{ago(end.at)}</time>
        </span>
        <span class="end-line">{end.line}</span>
        {end.question && <q>{end.question}</q>}
        <span><span class={`te-tag te-${WHY[end.why].tone}`}>{WHY[end.why].label}</span></span>
      </button>
      <footer>
        <Button icon="check" onClick={() => onSet("done")}>Done</Button>
        <Button icon="clock" onClick={() => onSet("later")}>Tomorrow</Button>
      </footer>
    </article>
  );
}

function Story({ end, onClose, onSet }: { end: End; onClose: () => void; onSet: (state: End["state"]) => void }) {
  const { data, error, load } = useData(() => call("chat", { id: end.id }), [end.id]);
  const { busy, run } = useDo();
  const copy = () => run("copy", async () => {
    await navigator.clipboard.writeText((await call("handover", { id: end.id })).text);
    await te.toast("Copied. Paste it into any AI to go on.");
  });
  return (
    <Sheet
      wide
      label={end.title}
      onClose={onClose}
      foot={
        <>
          <Button onClick={() => { onSet("done"); onClose(); }}>Done with it</Button>
          <Button icon="note" busy={busy === "copy"} onClick={() => void copy()}>Copy the story</Button>
          {end.link && <Button icon="open" onClick={() => void te.open(end.link)}>Open it there</Button>}
          <Button kind="primary" icon="chat" busy={busy === "here"} onClick={() => void run("here", async () => { await te.chat.open({ text: (await call("handover", { id: end.id })).text }); onClose(); })}>Go on here</Button>
        </>
      }
    >
      <div class="te-tile end-sum">
        <Md text={end.detail} />
        {end.question && <blockquote>{end.question}</blockquote>}
      </div>
      {error && <Problem text={error} onRetry={() => void load()} />}
      {!data && !error && <div class="te-skeleton" style={{ minHeight: "12rem" }} />}
      {data?.messages.map((item) => (
        <div key={item.at + item.role} class="end-msg" data-role={item.role}>
          <Md text={item.text} />
        </div>
      ))}
    </Sheet>
  );
}

function Apps({ onClose }: { onClose: () => void }) {
  const { data, set } = useData(() => call("apps"));
  const { run } = useDo();
  return (
    <Sheet label="Where to look" onClose={onClose}>
      {!data && <Spin />}
      {data?.map((app: Source) => (
        <div key={app.id} class="te-row end-app" data-found={app.found}>
          <Logo name={app.logo || app.name} size={2.5} />
          {app.found ? (
            <div class="te-grow"><Switch label={app.name} help={`${count(app.chats, "chat")} on this computer`} value={app.on} onChange={(on) => void run(app.id, async () => set(await call("apps.set", { id: app.id, on })))} /></div>
          ) : (
            <p><b>{app.name}</b><br /><span class="te-muted te-small">Not on this computer</span></p>
          )}
        </div>
      ))}
    </Sheet>
  );
}

function App() {
  const { data, error, load, set } = useData(() => call("ends"), [], { ends: (next: Ends) => next });
  const [why, setWhy] = useKept<End["why"] | "all">("why", "all");
  const [open, setOpen] = useState<End | null>(null);
  const [apps, setApps] = useState(false);
  const [looking, setLooking] = useState("");
  const { run } = useDo();
  useEffect(() => te.on<{ done: number; total: number; text: string }>("progress", (next) => setLooking(next.done < next.total ? next.text : "")), []);
  const list = (data?.ends ?? []).filter((end) => end.state === "open");
  useEffect(() => te.visible(list.map((end) => ({ kind: "item", id: end.id, title: `${end.title}: ${end.line}` }))), [data]);
  const shown = list.filter((end) => why === "all" || end.why === why);

  async function change(end: End, state: End["state"]) {
    const put = (next: End) => set((old) => ({ ...old!, ends: old!.ends.map((item) => (item.id === next.id ? next : item)) }));
    put({ ...end, state });
    const next = await run(end.id, () => call("set", { id: end.id, state, ...(state === "later" ? { until: new Date(Date.now() + 16 * 3_600_000).toISOString() } : {}) }));
    if (!next) return put(end);
    void te.toast(state === "done" ? "One less" : "Back tomorrow", { undo: () => { put(end); void call("set", { id: end.id, state: "open" }); } });
  }
  async function refresh() {
    setLooking("Looking");
    await run("refresh", () => call("refresh"));
    setLooking("");
    void load();
  }

  return (
    <main class="te-page">
      <Bar>
        <Segmented label="Show" value={why} onChange={setWhy} options={[{ value: "all", label: "All" }, ...(Object.keys(WHY) as End["why"][]).filter((key) => list.some((end) => end.why === key)).map((value) => ({ value, label: WHY[value].label }))]} />
        <Gap />
        <Button kind="float" icon="settings" onClick={() => setApps(true)}><span class="te-wide">Where to look</span></Button>
        <Button kind="float" icon="repeat" aria-label="Look again" busy={!!looking} onClick={() => void refresh()}><span class="te-wide">{looking || (data ? `Looked ${when(data.at)}` : "Look")}</span></Button>
      </Bar>
      {showingExamples() && <ExamplesNote onConnect={() => void setExamples(false).then(() => location.reload())} />}
      {error ? (
        <Problem text={error} onRetry={() => void load()} />
      ) : !data ? (
        <Loading />
      ) : !list.length ? (
        <Empty icon={data.checked ? "check" : "loose-ends"} title={data.checked ? "No loose ends" : "No AI chats found here"}>
          <p>{data.checked ? `It went through ${count(data.checked, "chat")}. Everything is read and finished.` : "It looks at chats that Claude Code, Codex, T3 Code and others keep on this computer. If yours are on another one, open the 3rdEye app there."}</p>
          {!data.checked && <Button onClick={() => void setExamples(true).then(() => location.reload())}>Look at examples</Button>}
        </Empty>
      ) : (
        <div class="te-stack">
          <section class="te-hero te-rise end-hero" style={{ "--a": "#6a22d8", "--turn": 35 }}>
            <img src="../cover.webp" alt="" />
            <h2>{data.headline}</h2>
            <div class="te-nums">
              {(Object.keys(WHY) as End["why"][]).filter((key) => data.counts[key]).map((key) => (
                <button key={key} type="button" aria-pressed={why === key} onClick={() => setWhy(why === key ? "all" : key)}><b>{data.counts[key]}</b> {WHY[key].many}</button>
              ))}
            </div>
          </section>
          <div class="te-flow" style={{ "--min": "22rem" }}>
            {shown.map((end, i) => <Card key={end.id} end={end} index={i + 1} onOpen={() => setOpen(end)} onSet={(state) => void change(end, state)} />)}
          </div>
        </div>
      )}
      {open && <Story key={open.id} end={open} onClose={() => setOpen(null)} onSet={(state) => void change(open, state)} />}
      {apps && <Apps onClose={() => { setApps(false); void load(); }} />}
    </main>
  );
}

page(App);
