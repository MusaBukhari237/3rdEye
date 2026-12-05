"use client";

import type { AppAction, AppInput, AppLink, AppSignIn, AppsState, AppType, FoundApp } from "@thirdeye/contract/apps";
import { type CSSProperties, type FormEvent, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { AppMark } from "../AppMark";
import { CheckIcon, DotsIcon, ExternalIcon, ListIcon, PlusIcon, RepeatIcon, SearchIcon, ShieldIcon, TrashIcon } from "../icons";
import { Menu, MenuItem } from "../Menu";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { LoadError, Loading, Segmented, Spinner } from "../ui";
import { Switch } from "./Controls";

const at = (id: string) => `/apps/${encodeURIComponent(id)}`;
const STATE: Record<AppLink["status"], string> = { connecting: "Waiting for you to sign in", ready: "Connected", signed_out: "Not signed in", error: "Has a problem", off: "Off" };
const ASK: Record<AppLink["ask"], string> = { changes: "Asks before it changes something", always: "Asks every time", never: "Never asks" };

type Act = <T>(key: string, work: () => Promise<T>) => Promise<T | undefined>;

/**
 * Opens a sign-in page. The window has to open right with the click or the browser blocks it,
 * so it opens empty and gets its address once we know it.
 */
async function signIn(ask: () => Promise<AppSignIn | AppLink | { url: string }>) {
  const page = window.open("about:blank", "_blank");
  try {
    const answer = await ask();
    if ("url" in answer && answer.url) {
      if (page) {
        page.opener = null;
        page.location.href = answer.url;
      } else window.location.href = answer.url;
    } else page?.close();
    return answer;
  } catch (error) {
    page?.close();
    throw error;
  }
}

/** Everything one app can do, with a switch for each. */
function Actions({ link, onClose }: { link: AppLink; onClose: () => void }) {
  const { data, error, mutate } = useSWR<AppAction[]>(`${at(link.id)}/actions`);
  const [query, setQuery] = useState("");
  const toast = useToast();
  const shown = data?.filter((action) => `${action.title} ${action.name} ${action.about}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Sheet label={`What ${link.name} can do`} onClose={onClose} width="38rem">
      <label className="field mb-3 flex items-center gap-2.5">
        <SearchIcon width={18} height={18} className="shrink-0 text-muted" />
        <input className="min-w-0 flex-1 bg-transparent outline-none" placeholder="Find" aria-label="Find an action" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {!data && !error && <Loading rows={4} />}
      {shown?.map((action) => (
        <div key={action.name} className="settings-row">
          <div className="min-w-0">
            <p className="font-medium">
              {action.title || action.name} {action.changes && <span className="chip ml-1">Changes things</span>}
            </p>
            <p className="line-clamp-2 text-sm text-muted">{action.about}</p>
          </div>
          <Switch
            checked={action.on}
            label={action.title || action.name}
            onChange={(on) =>
              void mutate(
                api(`${at(link.id)}/actions`, { method: "PUT", body: { name: action.name, on } }).then(() => data!.map((item) => (item === action ? { ...item, on } : item))),
                { optimisticData: data!.map((item) => (item === action ? { ...item, on } : item)), revalidate: false, rollbackOnError: true },
              ).catch((cause: unknown) => toast({ message: errorMessage(cause), tone: "error" }))
            }
          />
        </div>
      ))}
      {shown?.length === 0 && <p className="py-6 text-center text-muted">Nothing like that.</p>}
    </Sheet>
  );
}

function Rename({ link, onClose, act }: { link: AppLink; onClose: () => void; act: Act }) {
  const [name, setName] = useState(link.name);
  return (
    <Sheet label="What do you call it?" onClose={onClose} width="26rem">
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void act(link.id, () => api(at(link.id), { method: "PATCH", body: { name: name.trim() } })).then(onClose);
        }}
      >
        <input className="field" data-autofocus required maxLength={80} aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} />
        <button className="btn btn-primary">Save</button>
      </form>
    </Sheet>
  );
}

/** One connected account: how it is, how careful your AI is with it, and what is inside it. */
function Link({ link, busy, act }: { link: AppLink; busy: string; act: Act }) {
  const [open, setOpen] = useState<"" | "actions" | "rename" | "ask">("");
  const [want, setWant] = useState("");
  const good = link.on && link.status === "ready";
  const composio = link.type === "composio";
  const patch = (body: Partial<Pick<AppLink, "on" | "ask">>) => void act(link.id, () => api(at(link.id), { method: "PATCH", body }));
  return (
    <li className={`account flex-wrap ${composio ? "xl:col-span-2" : ""}`}>
      <span className={link.on ? "" : "opacity-40 grayscale"}>
        <AppMark name={link.logo || link.name} size={48} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg leading-tight font-medium">{link.name}</p>
        <p className="mt-0.5 flex min-w-0 items-center gap-2 text-sm text-muted">
          <span className="account-dot" data-state={!link.on ? "off" : link.status === "connecting" ? "checking" : link.status} />
          <span className="truncate" title={link.problem || link.where}>
            {!link.on ? "Off" : link.problem || (good ? link.account || `${link.actions} things it can do` : STATE[link.status])}
          </span>
        </p>
      </div>
      {busy === link.id ? (
        <Spinner className="size-5 text-accent" />
      ) : link.on && (link.status === "signed_out" || link.status === "connecting") ? (
        <button type="button" className={`btn ${link.status === "connecting" ? "" : "btn-primary"}`} onClick={() => void act(link.id, () => signIn(() => api<AppSignIn>(`${at(link.id)}/sign-in`, { method: "POST" })))}>
          {link.status === "connecting" ? "Open it again" : "Sign in"}
        </button>
      ) : link.on && link.status === "error" ? (
        <button type="button" className="btn" onClick={() => void act(link.id, () => api(`${at(link.id)}/check`, { method: "POST" }))}>
          Try again
        </button>
      ) : null}
      <Menu label={`More for ${link.name}`} trigger={<DotsIcon width={20} height={20} />} width="w-72">
        {(close) => {
          const then = (go: () => void) => () => {
            close();
            go();
          };
          return (
            <>
              <MenuItem onClick={then(() => setOpen("ask"))}>
                <ShieldIcon width={18} height={18} /> {ASK[link.ask]}
              </MenuItem>
              <MenuItem onClick={then(() => setOpen("actions"))}>
                <ListIcon width={18} height={18} /> What it can do
              </MenuItem>
              <MenuItem onClick={then(() => setOpen("rename"))}>
                <RepeatIcon width={18} height={18} /> Rename
              </MenuItem>
              <MenuItem onClick={then(() => patch({ on: !link.on }))}>
                <CheckIcon width={18} height={18} /> {link.on ? "Switch off for now" : "Switch on"}
              </MenuItem>
              <MenuItem danger onClick={then(() => void act(link.id, () => api(at(link.id), { method: "DELETE" })))}>
                <TrashIcon width={18} height={18} /> Disconnect
              </MenuItem>
            </>
          );
        }}
      </Menu>
      {composio && good && (
        <div className="flex w-full flex-wrap items-center gap-2 pt-1 pr-1.5">
          {link.inside
            .filter((app) => app.connected)
            .map((app) => (
              <span key={app.id} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-surface-2 py-1 pr-4 pl-1.5 text-sm font-medium">
                <AppMark name={app.logo || app.name} size={28} /> {app.name}
              </span>
            ))}
          <form
            className="flex min-w-56 flex-1 items-center gap-1 rounded-full border border-line pr-1 pl-4 focus-within:border-accent"
            onSubmit={(event) => {
              event.preventDefault();
              void act(link.id, () => signIn(() => api<{ url: string }>(`${at(link.id)}/connect`, { method: "POST", body: { app: want.trim() } }))).then((done) => done && setWant(""));
            }}
          >
            <input className="min-h-11 min-w-0 flex-1 bg-transparent outline-none" placeholder="Add Gmail, Slack, Sheets…" aria-label={`Connect an app in ${link.name}`} value={want} onChange={(event) => setWant(event.target.value)} />
            <button className="btn btn-primary min-h-9 px-4" disabled={!want.trim() || busy === link.id}>
              Connect
            </button>
          </form>
        </div>
      )}
      {open === "actions" && <Actions link={link} onClose={() => setOpen("")} />}
      {open === "rename" && <Rename link={link} act={act} onClose={() => setOpen("")} />}
      {open === "ask" && (
        <Sheet label={`When should it ask you about ${link.name}?`} onClose={() => setOpen("")} width="30rem">
          <div className="space-y-2">
            {(Object.keys(ASK) as AppLink["ask"][]).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={link.ask === value}
                className="tile flex min-h-16 w-full items-center gap-3 px-5 text-left font-medium aria-pressed:border-accent"
                onClick={() => {
                  patch({ ask: value });
                  setOpen("");
                }}
              >
                <span className="flex-1">
                  {ASK[value]}
                  <span className="block text-sm font-normal text-muted">
                    {{ changes: "Reading is free. Sending, adding or deleting waits for your yes.", always: "Also before it reads.", never: "For accounts where nothing can go wrong." }[value]}
                  </span>
                </span>
                {link.ask === value && <CheckIcon className="text-accent" />}
              </button>
            ))}
          </div>
          <p className="mt-4 text-sm text-muted">What runs by itself, like the heartbeat, can only read. It never sends or changes anything there.</p>
        </Sheet>
      )}
    </li>
  );
}

/** A key, for the apps that work with one. */
function KeySheet({ type, onClose, onAdd }: { type: AppType; onClose: () => void; onAdd: (input: AppInput) => Promise<unknown> }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      await onAdd({ type: type.id, key: key.trim() });
      onClose();
    } catch (error) {
      setProblem(errorMessage(error));
      setBusy(false);
    }
  }
  return (
    <Sheet label={`Connect ${type.name}`} onClose={onClose} width="30rem">
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center gap-4">
          <AppMark name={type.logo} color={type.color} size={56} />
          <p className="min-w-0 flex-1 text-muted">{type.blurb}</p>
        </div>
        {type.key_steps.length > 0 && (
          <ol className="list-decimal space-y-1.5 pl-5">
            {type.key_steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
        {type.key_url && (
          <a className="btn" href={type.key_url} target="_blank" rel="noreferrer">
            Open that page <ExternalIcon width={15} height={15} />
          </a>
        )}
        <label className="block">
          <span className="label">Paste the key here</span>
          <input className="field" type="password" autoComplete="off" required data-autofocus value={key} onChange={(event) => setKey(event.target.value)} />
        </label>
        {problem && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {problem}
          </p>
        )}
        <button className="btn btn-primary w-full" disabled={busy || !key.trim()}>
          {busy && <Spinner />} Connect
        </button>
      </form>
    </Sheet>
  );
}

function FoundList({ apps, picked, onPick }: { apps: FoundApp[]; picked: string[]; onPick: (ids: string[]) => void }) {
  return (
    <ul className="space-y-1.5">
      {apps.map((app) => {
        const on = app.added || picked.includes(app.id);
        return (
          <li key={app.id}>
            <label className={`tile flex min-h-16 items-center gap-3 px-3.5 py-2 ${app.added ? "opacity-60" : "cursor-pointer"}`}>
              <AppMark name={app.name} size={40} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{app.name}</span>
                <span className="block truncate text-sm text-muted">{app.added ? "You have it" : [app.from && `From ${app.from}`, app.where].filter(Boolean).join(", ")}</span>
                {app.needs.length > 0 && <span className="block text-sm text-warn">Still needs {app.needs.join(" and ")}</span>}
              </span>
              <input type="checkbox" className="switch" disabled={app.added} checked={on} onChange={() => onPick(on ? picked.filter((id) => id !== app.id) : [...picked, app.id])} />
            </label>
          </li>
        );
      })}
    </ul>
  );
}

/** Anything else that speaks MCP: an address, a command, or the settings a website tells you to paste somewhere. */
function Custom({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [way, setWay] = useState<"paste" | "address" | "program">("paste");
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [rows, setRows] = useState<[string, string][]>([["", ""]]);
  const [read, setRead] = useState<FoundApp[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      if (way === "paste" && !read) {
        const found = await api<FoundApp[]>("/apps/read", { method: "POST", body: { text } });
        setRead(found);
        setPicked(found.filter((app) => !app.added).map((app) => app.id));
        return;
      }
      if (way === "paste") await api("/apps/found", { method: "POST", body: { ids: picked } });
      else {
        const extra = Object.fromEntries(rows.filter(([key]) => key.trim()).map(([key, value]) => [key.trim(), value]));
        const [command = "", ...args] = (text.match(/"[^"]*"|\S+/g) ?? []).map((part) => part.replace(/^"|"$/g, ""));
        const input: AppInput = way === "address" ? { type: "custom", name, url: text.trim(), headers: extra } : { type: "custom", name, command, args, env: extra };
        await signIn(() => api<AppSignIn | AppLink>("/apps", { method: "POST", body: input }));
      }
      onDone();
      onClose();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet label="Add something else" onClose={onClose} width="36rem">
      <form onSubmit={submit} className="space-y-4">
        <Segmented
          label="How"
          value={way}
          onChange={(next) => {
            setWay(next);
            setRead(null);
            setText("");
            setProblem("");
          }}
          options={[
            { value: "paste", label: "Paste" },
            { value: "address", label: "Address" },
            { value: "program", label: "Program" },
          ]}
        />
        {way === "paste" ? (
          read ? (
            read.length ? <FoundList apps={read} picked={picked} onPick={setPicked} /> : <p className="text-muted">There was nothing to connect in that.</p>
          ) : (
            <label className="block">
              <span className="label">Anything their website tells you to add to Claude, Cursor or another AI app</span>
              <textarea className="field min-h-44 resize-y font-mono text-sm" data-autofocus required spellCheck={false} placeholder={'{ "mcpServers": { … } }\nhttps://example.com/mcp\nnpx -y some-server'} value={text} onChange={(event) => setText(event.target.value)} />
            </label>
          )
        ) : (
          <>
            <label className="block">
              <span className="label">Name</span>
              <input className="field" data-autofocus required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="block">
              <span className="label">{way === "address" ? "Address" : "Command"}</span>
              <input className="field font-mono text-sm" required type={way === "address" ? "url" : "text"} spellCheck={false} placeholder={way === "address" ? "https://example.com/mcp" : "npx -y some-server"} value={text} onChange={(event) => setText(event.target.value)} />
            </label>
            <fieldset className="space-y-2">
              <legend className="label">{way === "address" ? "Headers, if it needs a key" : "Variables, if it needs a key"}</legend>
              {rows.map(([key, value], i) => {
                const set = (next: [string, string]) => setRows(rows.map((row, at) => (at === i ? next : row)));
                return (
                  <div key={i} className="flex gap-2">
                    <input className="field flex-1 font-mono text-sm" aria-label="Name" placeholder={way === "address" ? "Authorization" : "API_KEY"} spellCheck={false} value={key} onChange={(event) => set([event.target.value, value])} />
                    <input className="field flex-[1.4]" aria-label="Value" type="password" autoComplete="off" value={value} onChange={(event) => set([key, event.target.value])} />
                  </div>
                );
              })}
              <button type="button" className="btn btn-quiet" onClick={() => setRows([...rows, ["", ""]])}>
                <PlusIcon width={16} height={16} /> One more
              </button>
            </fieldset>
            {way === "program" && <p className="rounded-2xl bg-surface-2 px-4 py-3 text-sm text-muted">This starts a program on this computer. Only add one you trust.</p>}
          </>
        )}
        {problem && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {problem}
          </p>
        )}
        <button className="btn btn-primary w-full" disabled={busy || (read !== null && !picked.length) || (!read && !text.trim())}>
          {busy && <Spinner />} {way === "paste" && !read ? "Have a look" : "Connect"}
        </button>
      </form>
    </Sheet>
  );
}

/** Composio first: one sign-in that opens a thousand apps. */
function Composio({ type, count, busy, onAdd, onKey }: { type: AppType; count: number; busy: boolean; onAdd: () => void; onKey: () => void }) {
  const row = ["gmail", "googlecalendar", "slack", "notion", "googledrive", "github", "outlook", "googlesheets", "hubspot", "linkedin"];
  return (
    <section className="pic composio" style={{ "--a": "#2347e8" } as CSSProperties}>
      <div className="relative">
        <h3 className="text-2xl font-medium tracking-tight">{count ? "Another Composio account?" : "One sign-in, a thousand apps"}</h3>
        <p className="mt-1 max-w-lg text-white/88">{count ? "Keep work and private apart. Your AI knows which is which." : type.blurb}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-6 font-medium text-[#0a0e1e] transition-transform hover:scale-[1.03]" disabled={busy} onClick={onAdd}>
            {busy ? <Spinner /> : <PlusIcon width={18} height={18} strokeWidth={2.4} />} {count ? "Add another account" : "Sign in to Composio"}
          </button>
          <button type="button" className="pic-btn min-h-12" onClick={onKey}>
            I have a key
          </button>
        </div>
      </div>
      <ul aria-hidden="true" className="composio-apps">
        {row.map((name) => (
          <li key={name}>
            <AppMark name={name} size={46} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Apps your AI can use: Composio accounts, well-known apps, and anything else that speaks MCP. */
export function Apps() {
  const { data, error, mutate } = useSWR<AppsState>("/apps");
  const found = useSWR<FoundApp[]>("/apps/found", { shouldRetryOnError: false, revalidateOnFocus: false });
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const [sheet, setSheet] = useState<"" | "custom" | "found">("");
  const [key, setKey] = useState<AppType | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  const act: Act = async (name, work) => {
    setBusy(name);
    try {
      return await work();
    } catch (cause) {
      toast({ message: errorMessage(cause), tone: "error" });
      return undefined;
    } finally {
      setBusy("");
      void mutate();
    }
  };
  if (error) return <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />;
  if (!data) return <Loading rows={3} />;

  const create = (input: AppInput) => api<AppSignIn | AppLink>("/apps", { method: "POST", body: input });
  const add = (type: AppType) => {
    if (type.sign_in === "key") return setKey(type);
    void act(type.id, () => (type.sign_in === "browser" ? signIn(() => create({ type: type.id })) : create({ type: type.id })));
  };
  const composio = data.types.find((type) => type.id === "composio");
  const accounts = data.links.filter((link) => link.type === "composio");
  const has = (id: string) => data.links.some((link) => link.type === id);
  const word = query.trim().toLowerCase();
  const types = data.types.filter((type) => type.id !== "composio" && (!has(type.id) || type.multiple) && (!word || `${type.name} ${type.blurb}`.toLowerCase().includes(word)));
  const shown = all || word ? types : types.slice(0, 9);
  const fresh = found.data?.filter((app) => !app.added) ?? [];

  return (
    <div className="space-y-6">
      <p className="-mt-2 max-w-2xl text-muted">Connect them once. Every AI here can use them, in chat and in the background, and your tools can too.</p>
      {data.links.length > 0 && (
        <ul className="grid gap-3 xl:grid-cols-2">
          {[...data.links]
            .sort((a, b) => Number(b.type === "composio") - Number(a.type === "composio") || a.name.localeCompare(b.name))
            .map((link) => (
              <Link key={link.id} link={link} busy={busy} act={act} />
            ))}
        </ul>
      )}
      {composio && <Composio type={composio} count={accounts.length} busy={busy === "composio"} onAdd={() => add(composio)} onKey={() => setKey(composio)} />}
      {fresh.length > 0 && (
        <button
          type="button"
          className="account w-full text-left"
          onClick={() => {
            setPicked(fresh.map((app) => app.id));
            setSheet("found");
          }}
        >
          <span className="flex">
            {fresh.slice(0, 3).map((app, i) => (
              <span key={app.id} className={i ? "-ml-4" : ""}>
                <AppMark name={app.name} size={44} />
              </span>
            ))}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-lg leading-tight font-medium">
              {fresh.length} already on this computer
            </span>
            <span className="block truncate text-sm text-muted">In {[...new Set(fresh.map((app) => app.from))].join(", ")}</span>
          </span>
          <span className="btn btn-primary">Bring them over</span>
        </button>
      )}
      <section aria-label="Add an app">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="mr-auto font-medium">One by one</h3>
          <label className="field flex w-full items-center gap-2.5 rounded-full sm:w-64">
            <SearchIcon width={18} height={18} className="shrink-0 text-muted" />
            <input className="min-w-0 flex-1 bg-transparent outline-none" placeholder="Find an app" aria-label="Find an app" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
        </div>
        <ul className="account-types">
          {shown.map((type) => (
            <li key={type.id}>
              <button type="button" className="account-type" disabled={!!busy} onClick={() => add(type)}>
                <AppMark name={type.logo} color={type.color} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{has(type.id) ? `Another ${type.name}` : type.name}</span>
                  <span className="line-clamp-2 block text-sm leading-snug text-muted">{type.blurb}</span>
                </span>
                {busy === type.id ? <Spinner /> : <PlusIcon width={18} height={18} className="shrink-0 text-muted" />}
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="account-type border-dashed" onClick={() => setSheet("custom")}>
              <span className="grid size-10 shrink-0 place-items-center rounded-[28%] bg-surface-2 text-accent">
                <PlusIcon width={20} height={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium">Something else</span>
                <span className="block text-sm leading-snug text-muted">Any MCP server, by link, settings or command</span>
              </span>
            </button>
          </li>
        </ul>
        {!word && types.length > 9 && (
          <button type="button" className="btn btn-quiet mt-2 w-full" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${types.length - 9} more`}
          </button>
        )}
      </section>
      {sheet === "custom" && <Custom onClose={() => setSheet("")} onDone={() => void mutate()} />}
      {sheet === "found" && (
        <Sheet
          label="Bring them over"
          onClose={() => setSheet("")}
          width="34rem"
          footer={
            <button
              type="button"
              className="btn btn-primary w-full"
              disabled={!picked.length || busy === "found"}
              onClick={() => void act("found", () => api("/apps/found", { method: "POST", body: { ids: picked } })).then(() => (setSheet(""), void found.mutate()))}
            >
              {busy === "found" && <Spinner />} Add {picked.length || ""}
            </button>
          }
        >
          <p className="mb-3 text-muted">They stay in the other apps too. Nothing there changes.</p>
          <FoundList apps={found.data ?? []} picked={picked} onPick={setPicked} />
        </Sheet>
      )}
      {key && (
        <KeySheet
          type={key}
          onClose={() => setKey(null)}
          onAdd={async (input) => {
            await create(input);
            await mutate();
          }}
        />
      )}
    </div>
  );
}
