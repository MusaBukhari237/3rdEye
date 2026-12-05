import { ago, Bar, Button, count, dayName, daysBetween, dayOf, Empty, ExamplesNote, Gap, Icon, IconButton, Loading, Logo, page, Problem, server, setExamples, Sheet, showingExamples, te, useData, useDo, Ways, when } from "@thirdeye/tool-ui";
import { useEffect, useState } from "preact/hooks";
import type { Methods, Need, Repo, Site, State } from "../types.ts";
import { demo } from "./demo.ts";

const call = server<Methods>(demo);
const KIND: Record<Need["kind"], { label: string; tone: string; icon: string }> = {
  failed: { label: "Build failed", tone: "hot", icon: "close" }, down: { label: "Site is down", tone: "hot", icon: "globe" }, security: { label: "Safety", tone: "hot", icon: "shield" },
  review: { label: "Waits for your review", tone: "warm", icon: "check" }, mention: { label: "Someone asks you", tone: "cool", icon: "message" }, issue: { label: "New issue", tone: "cool", icon: "note" },
};
const BUILD: Record<Repo["build"], string> = { ok: "Works", failed: "Broken", running: "Building", none: "" };

function NeedRow({ need, index }: { need: Need; index: number }) {
  const kind = KIND[need.kind];
  return (
    <div role="link" tabIndex={0} class="te-who te-card te-rise" style={{ "--i": index }} onClick={() => void te.open(need.url)} onKeyDown={(event) => event.key === "Enter" && event.target === event.currentTarget && void te.open(need.url)}>
      <span class={`cw-kind te-${kind.tone}`}><Icon name={kind.icon} /></span>
      <div>
        <div class="te-who-top"><b>{need.title}</b><time dateTime={need.at}>{ago(need.at)}</time></div>
        <p>{need.line}</p>
        <div class="te-who-tags"><span class={`te-tag te-${kind.tone}`}>{kind.label}</span>{need.repo && <span class="te-tag">{need.repo}</span>}</div>
      </div>
      {["failed", "down", "security"].includes(need.kind) && (
        <Button icon="chat" onClick={(event) => { event.stopPropagation(); void te.chat.open({ text: `Find out why and tell me what to do: ${need.title}. ${need.line} ${need.url}`, send: true }); }}>Find out why</Button>
      )}
    </div>
  );
}

/** Answer times as a small line of bars. A gap with a red foot is a time it didn't answer. */
function Pulse({ site }: { site: Site }) {
  const top = Math.max(...site.times, 400);
  return (
    <div class="cw-pulse" aria-hidden="true">
      {site.times.map((ms, i) => <i key={i} data-off={!ms} style={{ "--p": ms ? Math.max(0.08, ms / top) : 1 }} />)}
    </div>
  );
}

function SiteCard({ site, index, onChange }: { site: Site; index: number; onChange: (state: State) => void }) {
  const left = site.certificate_until ? daysBetween(dayOf(), site.certificate_until.slice(0, 10)) : 99;
  return (
    <li class="te-card te-rise cw-site" style={{ "--i": index }} data-up={site.up}>
      <header class="te-row">
        <i class="cw-dot" />
        <a href={site.url} target="_blank" rel="noreferrer" class="te-clip">{site.name}</a>
        <Gap />
        <IconButton name="trash" label={`Stop watching ${site.name}`} onClick={() => void call("sites.remove", { id: site.id }).then((state) => { onChange(state); void te.toast(`${site.name} isn't watched any more`, { undo: () => void call("sites.add", { url: site.url, name: site.name }).then(onChange) }); })} />
      </header>
      <p class="cw-big">{site.up ? <>{site.ms}<small> ms</small></> : "Down"}</p>
      <Pulse site={site} />
      <p class="te-muted te-small">{site.up ? `${site.uptime.toFixed(site.uptime === 100 ? 0 : 2)}% of the time online` : site.problem || `No answer since ${ago(site.since)}`}</p>
      {left <= 21 && <span class="te-tag te-warm">Certificate ends {dayName(site.certificate_until.slice(0, 10))}</span>}
    </li>
  );
}

function RepoCard({ repo, index, onChange }: { repo: Repo; index: number; onChange: (state: State) => void }) {
  const top = Math.max(...repo.days, 4);
  return (
    <li class="te-card te-rise cw-repo" style={{ "--i": index }}>
      <header class="te-row">
        <a href={repo.url} target="_blank" rel="noreferrer" class="te-clip">{repo.name}</a>
        <Gap />
        {repo.build !== "none" && <a href={repo.build_url || repo.url} target="_blank" rel="noreferrer" class={`te-tag te-${{ ok: "good", failed: "hot", running: "cool" }[repo.build as "ok"]}`}>{BUILD[repo.build]}</a>}
        <IconButton name="trash" label={`Stop watching ${repo.name}`} onClick={() => void call("repos.remove", { name: repo.name }).then((state) => { onChange(state); void te.toast(`${repo.name} isn't watched any more`, { undo: () => void call("repos.add", { name: repo.name }).then(onChange) }); })} />
      </header>
      <div class="cw-days" role="img" aria-label={`${count(repo.days.reduce((a, b) => a + b, 0), "change")} in two weeks`}>{repo.days.map((n, i) => <i key={i} style={{ "--p": n / top }} />)}</div>
      <p class="te-muted te-small">Last change {when(repo.pushed)}{repo.issues ? `, ${count(repo.issues, "open issue")}` : ""}</p>
      {repo.pulls.slice(0, 3).map((pull) => (
        <a key={pull.number} class="te-item" href={pull.url} target="_blank" rel="noreferrer"><i class="cw-dot" data-check={pull.checks} /><div><b class="te-clip">{pull.title}</b><p>{pull.yours ? "Yours" : pull.by}, {ago(pull.at)}</p></div></a>
      ))}
    </li>
  );
}

function Add({ state, onClose, onChange }: { state: State; onClose: () => void; onChange: (state: State) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ name: string; about: string; private: boolean; watched: boolean }[]>([]);
  const [token, setToken] = useState("");
  const { busy, run } = useDo();
  const site = /^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(q.trim()) && !/github\.com/.test(q);
  useEffect(() => {
    if (site || q.trim().length < 2) return setFound([]);
    const timer = setTimeout(() => void run("find", async () => setFound(await call("repos.find", { q: q.trim() }))), 350);
    return () => clearTimeout(timer);
  }, [q, site]);
  return (
    <Sheet label="What should it watch?" onClose={onClose}>
      <form onSubmit={(event) => { event.preventDefault(); if (site) void run("site", async () => { onChange(await call("sites.add", { url: /^https?:/.test(q) ? q.trim() : `https://${q.trim()}` })); onClose(); }, "It wasn't added."); }}>
        <input class="te-field cw-q" autoFocus placeholder="A website, or a repository" aria-label="A website, or a repository" value={q} onInput={(event) => setQ(event.currentTarget.value)} />
        {site && <Button type="submit" kind="primary" class="cw-full" busy={busy === "site"} icon="globe">Watch {q.trim().replace(/^https?:\/\//, "")}</Button>}
      </form>
      {found.map((repo) => (
        <div key={repo.name} class="te-item"><Logo name="github" size={2.25} /><div><b>{repo.name}</b><p>{repo.about || (repo.private ? "Private" : "")}</p></div>
          {repo.watched ? <span class="te-tag te-good">Watching</span> : <Button busy={busy === repo.name} onClick={() => void run(repo.name, async () => { onChange(await call("repos.add", { name: repo.name })); setFound(found.map((item) => (item === repo ? { ...item, watched: true } : item))); })}>Watch</Button>}
        </div>
      ))}
      <section class="te-tile cw-key">
        {state.github ? (
          <div class="te-row"><Logo name="github" /><div class="te-clip"><b>{state.github.login}</b><p class="te-muted te-small">{state.github.problem || "Private repositories too"}</p></div><Gap /><Button onClick={() => void run("off", async () => onChange(await call("github.connect", { token: "" })))}>Sign out</Button></div>
        ) : (
          <form onSubmit={(event) => { event.preventDefault(); void run("key", async () => { onChange(await call("github.connect", { token: token.trim() })); setToken(""); }, "That key doesn't work."); }}>
            <h3>Private repositories</h3>
            <Ways get={() => call("ways")} use={async (way) => { const answer = await call("github.useWay", { way }); if (!("sign_in" in answer)) onChange(answer); return answer; }} onUsed={() => {}} or="or with a key" />
            <p class="te-muted te-small">Make a key that can only read, then paste it here. <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Open that page</a></p>
            <div class="te-row"><input class="te-field" type="password" autoComplete="off" aria-label="GitHub key" placeholder="github_pat_…" value={token} onInput={(event) => setToken(event.currentTarget.value)} /><Button type="submit" busy={busy === "key"} disabled={!token.trim()}>Connect</Button></div>
          </form>
        )}
      </section>
    </Sheet>
  );
}

function App() {
  const { data: state, error, load, set } = useData(() => call("state"), [], { state: (next: State) => next });
  const [adding, setAdding] = useState(false);
  const { busy, run } = useDo();
  useEffect(() => te.visible((state?.needs ?? []).map((need) => ({ kind: "item", id: need.id, title: `${need.title}: ${need.line}` }))), [state]);
  if (error) return <main class="te-page"><Problem text={error} onRetry={() => void load()} /></main>;
  if (!state) return <main class="te-page"><Loading /></main>;
  const sheet = adding && <Add state={state} onClose={() => setAdding(false)} onChange={set} />;
  if (!state.repos.length && !state.sites.length) {
    return (
      <main class="te-page">
        <Empty icon="code" title="What should it watch?">
          <p>Type the address of your website or the name of a repository.</p>
          <div class="te-row"><Button onClick={() => void setExamples(true).then(() => location.reload())}>Look at examples</Button><Button kind="primary" onClick={() => setAdding(true)}>Add one</Button></div>
        </Empty>
        {sheet}
      </main>
    );
  }
  const down = state.sites.filter((site) => !site.up).length;
  const broken = state.repos.filter((repo) => repo.build === "failed").length;
  const good = !down && !broken;
  return (
    <main class="te-page">
      <Bar>
        <div class="te-float cw-sum"><i class="cw-dot" data-up={good} /><b>{good ? "All good" : [down && count(down, "site") + " down", broken && count(broken, "broken build")].filter(Boolean).join(", ")}</b></div>
        <Gap />
        <Button kind="float" icon="repeat" aria-label="Check now" busy={busy === "refresh"} onClick={() => void run("refresh", () => call("refresh").then(load))}><span class="te-wide">Checked {when(state.at)}</span></Button>
        <Button kind="primary" icon="add" class="cw-add" onClick={() => setAdding(true)}>Add</Button>
      </Bar>
      {showingExamples() && <ExamplesNote onConnect={() => void setExamples(false).then(() => location.reload())} />}
      <div class="te-stack">
        {state.needs.length > 0 && <div class="te-grid" style={{ "--min": "27rem" }}>{state.needs.slice(0, 6).map((need, i) => <NeedRow key={need.id} need={need} index={i} />)}</div>}
        {state.sites.length > 0 && <ul class="te-grid cw-list" style={{ "--min": "17rem" }} aria-label="Websites">{state.sites.map((site, i) => <SiteCard key={site.id} site={site} index={i + 3} onChange={set} />)}</ul>}
        {state.repos.length > 0 && <ul class="te-grid cw-list" style={{ "--min": "21rem" }} aria-label="Repositories">{state.repos.map((repo, i) => <RepoCard key={repo.name} repo={repo} index={i + 6} onChange={set} />)}</ul>}
      </div>
      {sheet}
    </main>
  );
}

page(App);
