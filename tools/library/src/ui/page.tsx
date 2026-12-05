import {
  ago, Bar, Button, count, type Depth, DepthSwitch, Empty, ExamplesNote, Gap, hueOf, Icon, Loading, Logo, Md, page, Problem, server, setExamples, Sheet, showingExamples, Spin, te, useData, useDo, useKept,
} from "@thirdeye/tool-ui";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Item, Methods } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);
const LINK = /https?:\/\/\S+/g;
const STATE: Partial<Record<Item["state"], string>> = { queued: "Waiting", reading: "Reading it", filing: "Connecting the ideas" };
const titleOf = (item: Item) => item.source?.title || item.url.replace(/^https?:\/\/(www\.)?/, "");
const siteOf = (item: Item) => (item.source?.site !== "Web" && item.source?.site) || new URL(item.url).hostname.replace(/^www\./, "");

/** A book cover made of its topic: one colour for each, the site's logo in the corner. */
function Cover({ item, onOpen, big, index }: { item: Item; onOpen: () => void; big?: boolean; index: number }) {
  const topic = item.card?.topic ?? "";
  return (
    <button type="button" class="lib-cover te-rise" data-big={big} style={{ "--h": hueOf(topic || item.url), "--i": index }} onClick={onOpen}>
      <span class="te-row"><Logo name={siteOf(item)} size={2.25} /><span class="te-clip">{item.source?.author || siteOf(item)}</span></span>
      <b>{titleOf(item)}</b>
      {big && <p>{item.card?.summary}</p>}
      <small>{topic}</small>
    </button>
  );
}

/** What is still being read, or couldn't be. */
function Line({ item, onChange, onSetup }: { item: Item; onChange: () => void; onSetup: () => void }) {
  const { busy, run } = useDo();
  const failed = item.state === "failed";
  return (
    <div class="te-item lib-line">
      <Logo name={siteOf(item)} size={2.25} />
      <div><b class="te-clip">{titleOf(item)}</b><p data-bad={failed}>{failed ? item.error : STATE[item.state]}</p></div>
      {failed ? (
        <>
          {/sign|cookie/i.test(item.error ?? "") && <Button kind="primary" onClick={onSetup}>Sign in</Button>}
          <Button busy={busy === "retry"} onClick={() => void run("retry", () => call("retry", { id: item.id }).then(onChange))}>Try again</Button>
          <button type="button" class="te-icon-btn" aria-label="Remove" onClick={() => void run("gone", () => call("remove", { id: item.id }).then(onChange))}><Icon name="close" size={18} /></button>
        </>
      ) : <Spin />}
    </div>
  );
}

function Reader({ item, onClose, onChange }: { item: Item; onClose: () => void; onChange: () => void }) {
  const { data } = useData(() => call("read", { id: item.id }), [item.id]);
  const { busy, run } = useDo();
  const card = item.card;
  useEffect(() => void call("recalled", { id: item.id }).catch(() => {}), [item.id]);
  return (
    <Sheet
      wide
      label={titleOf(item)}
      onClose={onClose}
      foot={
        <>
          <Button onClick={() => void run("remove", async () => {
            const gone = await call("remove", { id: item.id });
            onClose();
            onChange();
            void te.toast("Taken off the shelf", { undo: () => void call("restore", { item: gone }).then(onChange) });
          })}>Remove</Button>
          {item.note && !showingExamples() && <Button icon="memory" onClick={() => void te.open(`/memory?note=${encodeURIComponent(item.note!)}`)}>In your memory</Button>}
          <Button icon="chat" onClick={() => void te.chat.open({ text: `About “${titleOf(item)}” from my Library [${item.id}]: ` }).then(onClose)}>Ask about it</Button>
          <Button kind="primary" icon="open" onClick={() => void te.open(item.url)}>Open</Button>
        </>
      }
    >
      <div class="te-row lib-by"><Logo name={siteOf(item)} size={2.25} /><span class="te-muted">{[item.source?.author, siteOf(item), `saved ${ago(item.added)}`].filter(Boolean).join(", ")}</span></div>
      {card && (
        <>
          <p class="lib-sum">{card.summary}</p>
          {card.quotes.map((quote) => <blockquote key={quote}>{quote}</blockquote>)}
          <div class="lib-cols">
            {card.ideas.length > 0 && <section><h3>Ideas</h3><ul>{card.ideas.map((idea) => <li key={idea}>{idea}</li>)}</ul></section>}
            <section>
              {card.use && (
                <div class="te-tile lib-use">
                  <h3>For you</h3>
                  <p>{card.use}</p>
                  <Button icon="todos" busy={busy === "todo"} onClick={() => void run("todo", async () => { if (!showingExamples()) await te.todos.add({ title: card.use, description: `From ${titleOf(item)}: ${item.url}` }); await te.toast("On your list"); })}>Make a to-do</Button>
                </div>
              )}
              <p class="te-muted te-small">{card.evidence}</p>
              {item.source?.limitation && <p class="te-muted te-small">{item.source.limitation}</p>}
            </section>
          </div>
        </>
      )}
      {data?.source?.text && <details class="lib-text"><summary>Read the whole text</summary><p>{data.source.text}</p></details>}
    </Sheet>
  );
}

function Answer({ question, onClose }: { question: string; onClose: () => void }) {
  const { data, error, load } = useData(() => call("ask", { question }), [question]);
  return (
    <section class="te-card lib-answer te-rise">
      <header class="te-row"><h2>{question}</h2><Gap /><button type="button" class="te-icon-btn" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
      {error ? <Problem text={error} onRetry={() => void load()} /> : !data ? <p class="te-muted te-row"><Spin /> Looking through your shelf</p> : (
        <>
          <Md text={data.answer} />
          {data.sources.length > 0 && <div class="te-who-tags">{data.sources.map((source) => <a key={source.url} class="te-btn" href={source.url} target="_blank" rel="noreferrer"><Logo name={source.url} size={1.5} /> {source.title}</a>)}</div>}
        </>
      )}
    </section>
  );
}

function App() {
  const { data, error, load } = useData(async () => {
    const all: Item[] = [];
    for (let page = 0; page < 15; page++) {
      const next = await call("list", { page });
      all.push(...next.rows);
      if (!next.more) break;
    }
    return all;
  }, [], { changed: true });
  const recall = useData(() => call("recall"), [data?.length]);
  const [depth, setDepth] = useKept<Depth>("depth", "glance");
  const [topic, setTopic] = useState("");
  const [query, setQuery] = useState("");
  const [asked, setAsked] = useState("");
  const [open, setOpen] = useState<Item | null>(null);
  const { busy, run } = useDo();
  const saved = useMemo(() => (data ?? []).filter((item) => item.state === "saved"), [data]);
  const rest = (data ?? []).filter((item) => item.state !== "saved");
  const topics = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of saved) if (item.card?.topic) counts.set(item.card.topic, (counts.get(item.card.topic) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 12);
  }, [saved]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = saved.filter((item) => (!topic || item.card?.topic === topic) && words.every((word) => `${titleOf(item)} ${item.source?.author} ${item.card?.summary} ${item.card?.topic} ${item.card?.ideas.join(" ")}`.toLowerCase().includes(word)));
  useEffect(() => te.visible(shown.slice(0, 40).map((item) => ({ kind: "item", id: item.id, title: titleOf(item) }))), [data, topic, query]);

  const add = (text: string) =>
    run("add", async () => {
      const links = text.match(LINK);
      if (!links) throw new Error("There was no link in that.");
      await call("add", { links: links.join("\n") });
      await load();
      await te.toast(`${count(links.length, "link")} on the pile. Reading starts now.`);
    }, "It wasn't added.");
  // Paste or drop a link anywhere on the page.
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData("text") ?? "";
      if ((event.target as HTMLElement).closest?.("input,textarea") || !text.match(LINK)) return;
      event.preventDefault();
      void add(text);
    };
    const over = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      const text = event.dataTransfer?.getData("text/uri-list") || event.dataTransfer?.getData("text") || "";
      if (text.match(LINK)) void add(text);
    };
    addEventListener("paste", paste);
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    return () => { removeEventListener("paste", paste); removeEventListener("dragover", over); removeEventListener("drop", drop); };
  }, []);

  const setup = () => void te.open("/tool/library?setup=1");
  const isLink = LINK.test(query);
  LINK.lastIndex = 0;
  const worth = recall.data?.[0];
  if (error) return <main class="te-page"><Problem text={error} onRetry={() => void load()} /></main>;
  if (!data) return <main class="te-page"><Loading /></main>;
  return (
    <main class="te-page">
      <Bar>
        <DepthSwitch value={depth} onChange={setDepth} />
        <form class="te-search te-float lib-box" onSubmit={(event) => { event.preventDefault(); const text = query.trim(); if (!text) return; if (isLink) void add(text).then(() => setQuery("")); else { setAsked(text); setQuery(""); } }}>
          <Icon name={isLink ? "add" : "search"} size={18} />
          <input placeholder="Paste a link, or ask your shelf" aria-label="Paste a link, or ask your shelf" value={query} onInput={(event) => setQuery(event.currentTarget.value)} />
          {query.trim() && <Button type="submit" kind="primary" busy={busy === "add"}>{isLink ? "Save" : "Ask"}</Button>}
        </form>
        <Gap />
        <Button kind="float" icon="keys" onClick={setup}><span class="te-wide">Sign-ins</span></Button>
      </Bar>
      {showingExamples() && <ExamplesNote onConnect={() => void setExamples(false).then(() => location.reload())} />}
      <div class="te-stack">
        {asked && <Answer key={asked} question={asked} onClose={() => setAsked("")} />}
        {!data.length ? (
          <Empty icon="book" title="Nothing on your shelf yet">
            <p>Paste a link to an article, a video, a post or a paper. It gets read, and you get the ideas.</p>
            <Button onClick={() => void setExamples(true).then(() => location.reload())}>Look at examples</Button>
          </Empty>
        ) : (
          <>
            {depth === "glance" && !query && !topic && (
              <div class="te-board">
                {worth && (
                  <button type="button" class="te-hero te-rise lib-worth" style={{ "--a": "#c8541b", "--turn": 35 }} onClick={() => setOpen(worth)}>
                    <img src="../cover.webp" alt="" />
                    <p>Worth another look</p>
                    <h2>{worth.card?.use || worth.card?.summary}</h2>
                    <p>{titleOf(worth)}</p>
                  </button>
                )}
                <div class="te-col">
                  {rest.length > 0 && <section class="te-card lib-pile te-rise" style={{ "--i": 1 }}><h3>On the pile</h3>{rest.slice(0, 4).map((item) => <Line key={item.id} item={item} onChange={() => void load()} onSetup={setup} />)}{rest.length > 4 && <p class="te-muted te-small">And {rest.length - 4} more</p>}</section>}
                  <div class="lib-pair">{saved.slice(0, rest.length ? 2 : 4).map((item, i) => <Cover key={item.id} item={item} index={i + 2} onOpen={() => setOpen(item)} />)}</div>
                </div>
              </div>
            )}
            {topics.length > 1 && <div class="te-chips">{[["", saved.length] as [string, number], ...topics].map(([name, n]) => <button key={name} type="button" class="te-float lib-topic" aria-current={topic === name} onClick={() => setTopic(name)}><i style={{ "--c": name ? `oklch(0.62 0.18 ${hueOf(name)})` : "var(--fg)" }} /> {name || "Everything"} <small>{n}</small></button>)}</div>}
            {depth !== "glance" && rest.length > 0 && !query && !topic && <section class="te-card lib-pile">{rest.map((item) => <Line key={item.id} item={item} onChange={() => void load()} onSetup={setup} />)}</section>}
            {depth === "glance" ? (
              <div class="lib-shelf">{(query || topic ? shown : shown.slice(rest.length ? 2 : 4)).map((item, i) => <Cover key={item.id} item={item} index={Math.min(i + 4, 14)} onOpen={() => setOpen(item)} />)}</div>
            ) : (
              <div class="te-flow" style={{ "--min": depth === "detail" ? "28rem" : "23rem" }}>
                {shown.map((item, i) => (
                  <button key={item.id} type="button" class="te-card te-rise lib-card" style={{ "--i": Math.min(i, 12), "--h": hueOf(item.card?.topic || item.url) }} onClick={() => setOpen(item)}>
                    <span class="te-row"><Logo name={siteOf(item)} size={2.25} /><span class="te-clip te-muted">{item.source?.author || siteOf(item)}</span><Gap /><small>{item.card?.topic}</small></span>
                    <b>{titleOf(item)}</b>
                    <p>{item.card?.summary}</p>
                    {depth === "detail" && item.card && (
                      <>
                        {item.card.ideas.length > 0 && <ul>{item.card.ideas.slice(0, 4).map((idea) => <li key={idea}>{idea}</li>)}</ul>}
                        {item.card.use && <em>{item.card.use}</em>}
                      </>
                    )}
                  </button>
                ))}
              </div>
            )}
            {!shown.length && (query || topic) && <p class="te-muted lib-none">Nothing like that on your shelf. {query && !isLink && "Press Enter to ask anyway."}</p>}
          </>
        )}
      </div>
      {open && <Reader key={open.id} item={open} onClose={() => setOpen(null)} onChange={() => void load()} />}
    </main>
  );
}

page(App);
