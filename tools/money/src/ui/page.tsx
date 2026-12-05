import { Bar, Button, dayName, dayOf, daysBetween, Empty, ExamplesNote, Gap, Icon, Loading, Logo, money, monthName, page, Problem, Segmented, server, setExamples, Sheet, showingExamples, Switch, te, useData, useDo, useKept } from "@thirdeye/tool-ui";
import { useEffect, useState } from "preact/hooks";
import type { Bill, BillInput, Methods, State } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);
const KINDS: Record<Bill["category"], { label: string; color: string }> = {
  home: { label: "Home", color: "#2f7bff" }, apps: { label: "Apps", color: "#8b5cf6" }, fun: { label: "Fun", color: "#f43f7e" }, work: { label: "Work", color: "#0ea5b7" },
  insurance: { label: "Insurance", color: "#f59e0b" }, phone: { label: "Phone and internet", color: "#22b07d" }, health: { label: "Health", color: "#ef5a3c" }, loans: { label: "Loans", color: "#64748b" }, other: { label: "Other", color: "#94a3b8" },
};
const EVERY: Record<Bill["every"], string> = { once: "once", week: "a week", month: "a month", quarter: "every 3 months", year: "a year" };
const EMPTY: BillInput = { name: "", amount: 0, currency: "", every: "month", next: "", category: "other" };
const perMonth = (bill: BillInput) => bill.amount * { once: 0, week: 52 / 12, month: 1, quarter: 1 / 3, year: 1 / 12 }[bill.every];

function Editor({ bill, currency, onClose, onSaved }: { bill: Bill | BillInput; currency: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<BillInput>({ ...EMPTY, ...bill, currency: bill.currency || currency, next: bill.next || dayOf() });
  const [words, setWords] = useState("");
  const { busy, run } = useDo();
  const id = "id" in bill ? bill.id : "";
  const set = (patch: Partial<BillInput>) => setForm({ ...form, ...patch });
  const read = (input: { text?: string; file?: string }) => run("read", async () => setForm({ ...form, ...(await call("read", input)) }), "It couldn't read that.");
  async function save(event: Event) {
    event.preventDefault();
    const saved = await run("save", () => (id ? call("update", { ...form, id }) : call("add", form)), "It wasn't saved.");
    if (saved) onSaved();
  }
  return (
    <Sheet label={id ? form.name : "Add a bill"} onClose={onClose}>
      {!id && (
        <form class="bill-say" onSubmit={(event) => { event.preventDefault(); if (words.trim()) void read({ text: words.trim() }); }}>
          <input class="te-field" autoFocus placeholder="Netflix, 13.99 every month" aria-label="Say it in your words" value={words} onInput={(event) => setWords(event.currentTarget.value)} />
          <Button type="submit" kind="primary" busy={busy === "read"} disabled={!words.trim()}>Fill in</Button>
          <Button icon="image" onClick={() => void run("read", async () => { const [file] = await te.files.pick({ accept: "image/*,application/pdf" }); if (file) setForm({ ...form, ...(await call("read", { file: file.id })) }); }, "It couldn't read that.")}>Show it a bill</Button>
        </form>
      )}
      <form class="bill-form" onSubmit={save}>
        <label class="bill-wide">Name<input class="te-field" required value={form.name} onInput={(event) => set({ name: event.currentTarget.value })} /></label>
        <label>Amount<input class="te-field" required inputMode="decimal" type="number" min="0" step="any" value={form.amount || ""} onInput={(event) => set({ amount: Number(event.currentTarget.value) })} /></label>
        <label>Currency<input class="te-field" required maxLength={3} value={form.currency} onInput={(event) => set({ currency: event.currentTarget.value.toUpperCase() })} /></label>
        <label>How often<select class="te-field" value={form.every} onChange={(event) => set({ every: event.currentTarget.value as Bill["every"] })}>{Object.entries(EVERY).map(([value, label]) => <option key={value} value={value}>{label[0]!.toUpperCase() + label.slice(1)}</option>)}</select></label>
        <label>Next time<input class="te-field" required type="date" value={form.next} onInput={(event) => set({ next: event.currentTarget.value })} /></label>
        <label class="bill-wide">Kind<select class="te-field" value={form.category} onChange={(event) => set({ category: event.currentTarget.value as Bill["category"] })}>{Object.entries(KINDS).map(([value, kind]) => <option key={value} value={value}>{kind.label}</option>)}</select></label>
        <div class="bill-wide"><Switch label="Paid automatically" help="You only get told, not asked." value={form.auto ?? false} onChange={(auto) => set({ auto })} /></div>
        <footer class="bill-wide">
          {id && <Button kind="danger" onClick={() => void run("remove", async () => { await call("remove", { id }); onSaved(); void te.toast(`${form.name} removed`, { undo: () => void call("add", form).then(onSaved) }); })}>Remove</Button>}
          <Gap />
          <Button type="submit" kind="primary" busy={busy === "save"}>Save</Button>
        </footer>
      </form>
    </Sheet>
  );
}

/** Where the month goes: one bar, cut by kind. */
function Split({ state, kind, onKind }: { state: State; kind: string; onKind: (kind: Bill["category"] | "all") => void }) {
  const parts = state.by_category.filter((part) => part.month > 0).sort((a, b) => b.month - a.month);
  return (
    <section class="te-card bill-split te-rise" style={{ "--i": 1 }}>
      <h3>Where it goes</h3>
      <div class="bill-bar" aria-hidden="true">{parts.map((part) => <i key={part.category} style={{ flexGrow: part.month, background: KINDS[part.category].color }} data-off={kind !== "all" && kind !== part.category} />)}</div>
      <ul>
        {parts.map((part) => (
          <li key={part.category}>
            <button type="button" aria-pressed={kind === part.category} onClick={() => onKind(kind === part.category ? "all" : part.category)}>
              <i style={{ background: KINDS[part.category].color }} /> {KINDS[part.category].label} <b>{money(part.month, state.currency, 0)}</b>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Months({ state }: { state: State }) {
  const top = Math.max(...state.months.map((month) => month.total), 1);
  return (
    <section class="te-card bill-months te-rise" style={{ "--i": 2 }} aria-label="The months">
      <h3>The months</h3>
      <div>
        {state.months.map((month, i) => (
          <figure key={month.month} data-now={month.month === dayOf().slice(0, 7)}>
            <b>{money(month.total, state.currency, 0)}</b>
            <i style={{ "--p": month.total / top, "--i": i }} />
            <figcaption>{monthName(`${month.month}-01`, true)}</figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

function App() {
  const { data: state, error, load } = useData(() => call("state"), [], { state: (next: State) => next });
  const [kind, setKind] = useState<Bill["category"] | "all">("all");
  const [sort, setSort] = useKept<"next" | "cost">("sort", "next");
  const [edit, setEdit] = useState<Bill | BillInput | null>(null);
  const { busy, run } = useDo();
  useEffect(() => te.visible((state?.bills ?? []).map((bill) => ({ kind: "item", id: bill.id, title: `${bill.name}, ${money(bill.amount, bill.currency)} ${EVERY[bill.every]}, next ${bill.next}` }))), [state]);
  if (error) return <main class="te-page"><Problem text={error} onRetry={() => void load()} /></main>;
  if (!state) return <main class="te-page"><Loading /></main>;

  const bills = state.bills.filter((bill) => bill.state !== "ended" && (kind === "all" || bill.category === kind)).sort((a, b) => (sort === "cost" ? perMonth(b) - perMonth(a) : a.next.localeCompare(b.next)));
  const editor = edit && <Editor bill={edit} currency={state.currency} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} />;
  if (!state.bills.length && !state.found.length) {
    return (
      <main class="te-page">
        <Empty icon="money" title="What do you pay for?">
          <p>Add a bill in your own words, or show it one.{state.mail ? " It can also look through your mail." : ""}</p>
          <div class="te-row">
            <Button onClick={() => void setExamples(true).then(() => location.reload())}>Look at examples</Button>
            {state.mail && <Button busy={busy === "look"} onClick={() => void run("look", async () => { await call("look"); await load(); })}>Look in my mail</Button>}
            <Button kind="primary" onClick={() => setEdit(EMPTY)}>Add one</Button>
          </div>
        </Empty>
        {editor}
      </main>
    );
  }
  const soon = state.bills.filter((bill) => bill.state === "active" && daysBetween(dayOf(), bill.next) <= 7);
  return (
    <main class="te-page">
      <Bar>
        <Segmented label="Order" value={sort} onChange={setSort} options={[{ value: "next", label: "Next first" }, { value: "cost", label: "Dearest first" }]} />
        <Gap />
        {state.mail && <Button kind="float" icon="mail" busy={busy === "look"} onClick={() => void run("look", async () => { await call("look"); await load(); })}><span class="te-wide">Look in my mail</span></Button>}
        <Button kind="primary" icon="add" class="bill-add" onClick={() => setEdit(EMPTY)}>Add</Button>
      </Bar>
      {showingExamples() && <ExamplesNote onConnect={() => void setExamples(false).then(() => location.reload())} />}
      <div class="te-stack">
        <div class="bill-top">
          <section class="te-hero te-rise" style={{ "--a": "#2c30c4", "--turn": -40 }}>
            <img src="../cover.webp" alt="" />
            <h2>{money(state.month, state.currency, 0)} <small>a month</small></h2>
            <p>{soon.length ? `${soon.length === 1 ? `${soon[0]!.name} is` : `${soon.length} are`} due in the next seven days.` : "Nothing is due in the next seven days."}</p>
            <div class="te-nums"><span><b>{money(state.left_this_month, state.currency, 0)}</b> still to come this month</span><span><b>{money(state.year, state.currency, 0)}</b> a year</span></div>
          </section>
          <div class="te-col bill-charts"><Split state={state} kind={kind} onKind={setKind} /><Months state={state} /></div>
        </div>
        {state.found.map((bill) => (
          <section key={bill.id} class="te-card bill-found te-rise">
            <Logo name={bill.domain || bill.name} />
            <div><b>Is this yours? {bill.name}, {money(bill.amount, bill.currency)} {EVERY[bill.every]}</b><p>{bill.why}</p></div>
            <Button onClick={() => void run(bill.id, () => call("found.answer", { id: bill.id, add: false }).then(load))}>No</Button>
            <Button kind="primary" onClick={() => void run(bill.id, () => call("found.answer", { id: bill.id, add: true }).then(load))}>Add it</Button>
          </section>
        ))}
        <ul class="te-grid bill-list" style={{ "--min": "21rem" }}>
          {bills.map((bill, i) => {
            const away = daysBetween(dayOf(), bill.next);
            return (
              <li key={bill.id} class="te-card te-rise" style={{ "--i": Math.min(i + 3, 12) }} data-state={bill.state}>
                <button type="button" onClick={() => setEdit(bill)}>
                  <Logo name={bill.domain || bill.name} size={3.25} />
                  <span><b>{bill.name}</b><small>{bill.state === "paused" ? "Paused" : `${dayName(bill.next)}${bill.auto ? ", by itself" : ""}`}</small>{bill.note && <em>{bill.note}</em>}</span>
                  <strong>{money(bill.amount, bill.currency)}<small>{EVERY[bill.every]}</small></strong>
                </button>
                {away <= 3 && !bill.auto && bill.state === "active" && (
                  <Button icon="check" busy={busy === bill.id} onClick={() => void run(bill.id, async () => { await call("paid", { id: bill.id }); await load(); void te.toast(`${bill.name} is paid`, { undo: () => void call("update", { id: bill.id, next: bill.next }).then(load) }); })}>Paid</Button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {editor}
    </main>
  );
}

page(App);
