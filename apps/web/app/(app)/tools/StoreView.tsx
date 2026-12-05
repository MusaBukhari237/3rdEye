"use client";

import type { ChatSession } from "@thirdeye/contract/chat";
import type { InstalledTool, StoreTool } from "@thirdeye/contract/tools";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type CSSProperties, type FormEvent, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { CheckIcon, PlusIcon, SearchIcon, SparkIcon } from "@/components/icons";
import { NavIcon } from "@/components/NavIcon";
import { Sheet } from "@/components/Sheet";
import { Thumb, tintStyle } from "@/components/Thumb";
import { AddSheet, ToolCover } from "@/components/tools/ToolAbout";
import { LoadError, Page, Segmented, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { CATEGORIES, type Inspection, sourceOf, type ToolSource, useToolActions, useTools } from "@/lib/tools";

const stateOf = (tool: InstalledTool) => (!tool.enabled ? "Off" : tool.needs_setup ? "Finish setting up" : tool.problem ? "Needs you" : tool.update ? "Update ready" : tool.status_line || "On");

/** Tools you have: quick way in, and what they need. */
function Yours({ tools }: { tools: InstalledTool[] }) {
  return (
    <section aria-label="Your tools" className="mb-6">
      <h2 className="sr-only">Yours</h2>
      <ul className="no-bar fade-x -mx-3 flex gap-3 overflow-x-auto px-3 py-1 md:-mx-5 md:px-5">
        {tools.map((tool) => (
          <li key={tool.id} className="shrink-0">
            <Link href={`/tools/${tool.id}`} className="float flex min-h-16 items-center gap-3 rounded-3xl p-2 pr-5 transition-transform duration-300 hover:-translate-y-0.5">
              <ToolCover manifest={tool.manifest} className={`size-12 rounded-2xl [&_svg]:size-6 ${tool.enabled ? "" : "opacity-50 grayscale"}`} />
              <span>
                <span className="block leading-tight font-medium">{tool.manifest.name}</span>
                <span className={`block max-w-48 truncate text-sm ${tool.enabled && (tool.problem || tool.needs_setup) ? "text-warn" : "text-muted"}`}>{stateOf(tool)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Card({ tool, big, index, busy, onAdd }: { tool: StoreTool; big: boolean; index: number; busy: boolean; onAdd: () => void }) {
  const { manifest } = tool;
  return (
    <li className={`store-card pic pic-lift rise ${big ? "store-big" : ""}`} style={{ ...tintStyle(manifest.tint), "--i": index } as CSSProperties}>
      {tool.cover_url ? <Thumb thumb={{ kind: "image", url: tool.cover_url, tint: manifest.tint }} clear="auto" /> : <ToolCover manifest={manifest} className="absolute! inset-0 rounded-[inherit]" />}
      <Link href={`/tools/${tool.id}`} className="absolute inset-0 rounded-[inherit]" aria-label={`About ${manifest.name}`} />
      <div className="todo-words pointer-events-none relative p-5">
        <p className={`flex items-center gap-2 font-medium ${big ? "text-3xl tracking-tight" : "text-xl"}`}>
          <NavIcon name={manifest.icon} width={big ? 28 : 21} height={big ? 28 : 21} className="shrink-0" /> {manifest.name}
        </p>
        <p className={`mt-1 leading-snug text-white/90 ${big ? "max-w-md text-lg" : "line-clamp-2"}`}>{manifest.tagline}</p>
        {tool.installed ? (
          <span className="mt-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium">
            <CheckIcon width={17} height={17} strokeWidth={2.6} /> You have it
          </span>
        ) : (
          <button type="button" className="pointer-events-auto relative mt-3 inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-medium text-[#0a0e1e] transition-transform hover:scale-[1.04] active:scale-95" disabled={busy} onClick={onAdd}>
            {busy ? <Spinner /> : <PlusIcon width={17} height={17} strokeWidth={2.4} />} {busy ? "Adding" : "Add"}
          </button>
        )}
      </div>
    </li>
  );
}

/** A tool someone else made: paste the link, see what it is, decide. */
function FromLink({ start = "", onClose, onFound }: { start?: string; onClose: () => void; onFound: (source: ToolSource, found: Inspection) => void }) {
  const [text, setText] = useState(start);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function look(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    const source: ToolSource = /^([a-z]:[\\/]|\/|~)/i.test(value) ? { source: "folder", path: value } : { source: "repo", repo: value };
    setBusy(true);
    setProblem("");
    try {
      onFound(source, await api<Inspection>("/tools/inspect", { method: "POST", body: source }));
    } catch (error) {
      setProblem(errorMessage(error));
      setBusy(false);
    }
  }
  return (
    <Sheet label="Add from a link" onClose={onClose} width="30rem">
      <form onSubmit={look} className="space-y-4">
        <p className="text-muted">Paste the address of a tool on GitHub or GitLab, or a folder on this computer. Nothing runs until you have seen what it is.</p>
        <input className="field" data-autofocus required placeholder="https://github.com/someone/their-tool" aria-label="Address or folder" spellCheck={false} value={text} onChange={(event) => setText(event.target.value)} />
        {problem && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {problem}
          </p>
        )}
        <button type="submit" className="btn btn-primary w-full" disabled={busy || !text.trim()}>
          {busy && <Spinner />} {busy ? "Having a look" : "Have a look"}
        </button>
      </form>
    </Sheet>
  );
}

const IDEAS = ["Track my weight and show a chart", "Tell me when a product gets cheaper", "Count down to the days that matter"];

/** A tool that doesn't exist yet. It is built in a chat, where you can watch, answer and change it. */
function AskForOne({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function make(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const chat = await api<ChatSession>("/tools/make", { method: "POST", body: { brief } });
      router.push(`/chat?s=${encodeURIComponent(chat.id)}`);
    } catch (error) {
      setProblem(errorMessage(error));
      setBusy(false);
    }
  }
  return (
    <Sheet label="What should it do?" onClose={onClose} width="34rem">
      <form onSubmit={make} className="space-y-4">
        <textarea className="field min-h-36 resize-none" data-autofocus required maxLength={12000} aria-label="What the tool should do" placeholder="Say it like you would to a friend who builds things." value={brief} onChange={(event) => setBrief(event.target.value)} />
        {!brief && (
          <div className="flex flex-wrap gap-2">
            {IDEAS.map((idea) => (
              <button key={idea} type="button" className="btn" onClick={() => setBrief(idea)}>
                {idea}
              </button>
            ))}
          </div>
        )}
        {problem && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {problem}
          </p>
        )}
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm text-muted">You see it before it is added.</p>
          <button type="submit" className="btn btn-primary min-w-32" disabled={busy || !brief.trim()}>
            {busy && <Spinner />} Build it
          </button>
        </div>
      </form>
    </Sheet>
  );
}

export function StoreView() {
  const router = useRouter();
  const store = useSWR<StoreTool[]>("/store");
  const { tools } = useTools();
  const { add, busy } = useToolActions();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<"all" | keyof typeof CATEGORIES>("all");
  // The store's "Add to my 3rdEye" comes here with ?add=<repository>.
  const [linking, setLinking] = useState<string | false>(false);
  useEffect(() => {
    const add = new URLSearchParams(location.search).get("add");
    if (add && /^https:\/\//.test(add)) {
      setLinking(add);
      router.replace("/tools");
    }
  }, [router]);
  const [making, setMaking] = useState(false);
  const [found, setFound] = useState<{ source: ToolSource; found: Inspection } | null>(null);

  const list = useMemo(() => {
    const word = query.trim().toLowerCase();
    return (store.data ?? [])
      .filter((tool) => (category === "all" || tool.manifest.category === category) && (!word || `${tool.manifest.name} ${tool.manifest.tagline} ${tool.manifest.about}`.toLowerCase().includes(word)))
      .sort((a, b) => Number(b.featured) - Number(a.featured));
  }, [store.data, query, category]);
  const kinds = Object.entries(CATEGORIES).filter(([id]) => store.data?.some((tool) => tool.manifest.category === id)) as [keyof typeof CATEGORIES, string][];

  return (
    <Page title="Tools" aside="Give 3rdEye more to look after">
      <div className="mb-5 flex flex-wrap items-center gap-2.5">
        <label className="float flex h-12 min-w-56 flex-1 items-center gap-2.5 rounded-full px-5 md:max-w-80">
          <SearchIcon width={19} height={19} className="shrink-0 text-muted" />
          <input className="min-w-0 flex-1 bg-transparent outline-none" placeholder="What should it do?" aria-label="Search tools" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        {kinds.length > 1 && (
          <div className="float no-bar max-w-full overflow-x-auto rounded-full">
            <Segmented label="Kind" value={category} onChange={setCategory} options={[{ value: "all", label: "All" }, ...kinds.map(([value, label]) => ({ value, label }))]} />
          </div>
        )}
        <button type="button" className="btn float min-h-12 md:ml-auto" onClick={() => setLinking("")}>
          <PlusIcon width={18} height={18} /> From a link
        </button>
      </div>

      {tools.length > 0 && !query && category === "all" && <Yours tools={tools} />}
      {store.error && <LoadError message={errorMessage(store.error)} onRetry={() => void store.mutate()} />}

      <ul className="store-grid">
        {list.map((tool, i) => (
          <Card
            key={tool.id}
            tool={tool}
            index={i}
            big={i === 0 && !query && category === "all"}
            busy={busy === tool.id}
            onAdd={async () => {
              // Ours are known. Anything from outside is looked at first, on its own page.
              if (tool.repo !== "builtin") return router.push(`/tools/${tool.id}`);
              if (await add(tool.id, sourceOf(tool))) router.push(`/tool/${tool.id}`);
            }}
          />
        ))}
        {store.data && (
          <li className="store-card card rise flex flex-col justify-between p-5" style={{ "--i": list.length } as CSSProperties}>
            <SparkIcon width={34} height={34} strokeWidth={1.5} className="text-accent" />
            <div>
              <p className="text-xl font-medium">Something of your own?</p>
              <p className="mt-1 leading-snug text-muted">Say what it should do. Your AI builds it and puts it here.</p>
              <button
                type="button"
                className="btn btn-primary mt-3"
                onClick={() => setMaking(true)}
              >
                Ask for a tool
              </button>
            </div>
          </li>
        )}
      </ul>

      {making && <AskForOne onClose={() => setMaking(false)} />}
      {linking !== false && (
        <FromLink
          start={linking}
          onClose={() => setLinking(false)}
          onFound={(source, inspection) => {
            setLinking(false);
            setFound({ source, found: inspection });
          }}
        />
      )}
      {found && <AddSheet {...found} onClose={() => setFound(null)} onAdded={(id) => router.push(`/tool/${id}`)} />}
    </Page>
  );
}
