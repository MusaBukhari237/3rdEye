"use client";

import type { StoreTool, ToolManifest } from "@thirdeye/contract/tools";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import useSWR from "swr";
import { BackIcon, ExternalIcon, HeartIcon, PlusIcon, SettingsIcon } from "@/components/icons";
import { NavIcon } from "@/components/NavIcon";
import { Thumb, tintStyle } from "@/components/Thumb";
import { About, AddSheet, Permissions, RemoveSheet, ToolCover } from "@/components/tools/ToolAbout";
import { ToolSettingsForm } from "@/components/tools/ToolSettingsForm";
import { Loading, LoadError, Page, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { CATEGORIES, type Inspection, sourceOf, type ToolSource, useToolActions, useTools } from "@/lib/tools";

/** Everything about one tool: what it does, what it may do, and the switches once you have it. */
export function ToolDetails({ id }: { id: string }) {
  const router = useRouter();
  const { tools, ready } = useTools();
  const tool = tools.find((item) => item.id === id);
  const store = useSWR<StoreTool>(`/store/${encodeURIComponent(id)}`, { shouldRetryOnError: false });
  const { add, enable, update, act, busy } = useToolActions();
  const [asking, setAsking] = useState<{ source: ToolSource; found: Inspection } | null>(null);
  const [removing, setRemoving] = useState(false);
  const manifest: ToolManifest | undefined = tool?.manifest ?? store.data?.manifest;

  if (!manifest) {
    return (
      <Page title="Tools">
        {!ready || (!store.data && !store.error) ? <Loading rows={3} /> : <LoadError message="This tool isn't in the store any more." onRetry={() => void store.mutate()} />}
      </Page>
    );
  }
  const working = busy === id;

  async function take() {
    if (!store.data) return;
    const source = sourceOf(store.data);
    if (store.data.repo === "builtin") {
      if (await add(id, source)) router.push(`/tool/${id}`);
      return;
    }
    const found = await act(id, "It couldn't be read.", () => api<Inspection>("/tools/inspect", { method: "POST", body: source }));
    if (found) setAsking({ source, found });
  }

  return (
    <Page title={manifest.name} aside={CATEGORIES[manifest.category]}>
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <section className="pic rise store-hero" style={tintStyle(manifest.tint)}>
          {store.data?.cover_url ? <Thumb thumb={{ kind: "image", url: store.data.cover_url, tint: manifest.tint }} clear="auto" /> : <ToolCover manifest={manifest} className="absolute! inset-0 rounded-[inherit]" />}
          <Link href="/tools" className="pic-btn absolute! top-4 left-4 w-11 px-0" aria-label="All tools">
            <BackIcon width={19} height={19} />
          </Link>
          <div className="todo-words relative p-6 md:p-8">
            <p className="text-4xl leading-[1.05] font-medium tracking-tight text-balance md:text-5xl">{manifest.tagline}</p>
            <div className="mt-6 flex flex-wrap items-center gap-2">
              {tool ? (
                <>
                  {tool.enabled && manifest.page && (
                    <Link href={`/tool/${id}`} className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-6 font-medium text-[#0a0e1e]">
                      {tool.needs_setup ? "Finish setting up" : "Open"}
                    </Link>
                  )}
                  {tool.update && (
                    <button type="button" className="pic-btn min-h-12" disabled={working} onClick={() => void update(tool)}>
                      {working && <Spinner />} Update to {tool.update}
                    </button>
                  )}
                  <button type="button" className="pic-btn min-h-12" disabled={working} onClick={() => void enable(tool, !tool.enabled)}>
                    {tool.enabled ? "Switch off" : "Switch on"}
                  </button>
                </>
              ) : (
                <button type="button" className="inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-7 font-medium text-[#0a0e1e] transition-transform hover:scale-[1.03]" disabled={working} onClick={() => void take()}>
                  {working ? <Spinner /> : <PlusIcon width={18} height={18} strokeWidth={2.4} />} {working ? "Adding" : "Add it"}
                </button>
              )}
            </div>
          </div>
        </section>

        {tool?.problem && tool.enabled && (
          <p role="alert" className="card flex flex-wrap items-center justify-between gap-3 rounded-3xl! bg-danger-soft px-5 py-3.5 text-danger">
            {tool.problem}
            {manifest.setup && (
              <Link href={`/tool/${id}?setup=1`} className="btn">
                Fix it
              </Link>
            )}
          </p>
        )}

        <div className="grid items-start gap-4 lg:grid-cols-[1.6fr_1fr]">
          <section aria-label="About" className="card rise p-6 md:p-7">
            <About manifest={manifest} />
            {!!store.data?.screenshots.length && (
              <ul className="no-bar -mx-6 mt-5 flex snap-x gap-3 overflow-x-auto px-6">
                {store.data.screenshots.map((url) => (
                  <li key={url} className="shrink-0 snap-start overflow-hidden rounded-2xl border border-line">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" loading="lazy" className="h-64 w-auto" />
                  </li>
                ))}
              </ul>
            )}
          </section>
          <div className="space-y-4">
            {manifest.heartbeat && (
              <section className="card rise flex gap-3.5 p-5">
                <HeartIcon className="mt-0.5 shrink-0 text-[#ff3355]" fill="currentColor" />
                <div>
                  <h2 className="font-medium">With every heartbeat</h2>
                  <p className="text-muted">{manifest.heartbeat.label}</p>
                </div>
              </section>
            )}
            {tool && !!manifest.settings?.length && (
              <section className="card rise p-5">
                <h2 className="mb-2 flex items-center gap-2 font-medium">
                  <SettingsIcon width={19} height={19} /> Settings
                </h2>
                <ToolSettingsForm tool={tool} />
                {manifest.setup && (
                  <Link href={`/tool/${id}?setup=1`} className="btn mt-3 w-full">
                    Set up again
                  </Link>
                )}
              </section>
            )}
            <section className="card rise p-5">
              <h2 className="mb-3 font-medium">It can</h2>
              <Permissions manifest={manifest} />
            </section>
            {!!manifest.commands?.length && (
              <section className="card rise p-5">
                <h2 className="mb-2 font-medium">Find it with Ctrl K</h2>
                <ul className="space-y-1.5">
                  {manifest.commands.map((command) => (
                    <li key={command.id} className="flex items-center gap-2.5">
                      <NavIcon name={command.icon ?? manifest.icon} width={18} height={18} className="text-muted" />
                      <span className="flex-1">{command.title}</span>
                      {command.shortcut && <kbd className="chip">{command.shortcut.replaceAll("+", " ")}</kbd>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {manifest.repo && (
              <a href={manifest.repo} target="_blank" rel="noreferrer" className="btn float w-full">
                See how it is made <ExternalIcon width={16} height={16} />
              </a>
            )}
            <footer className="flex flex-wrap items-center justify-between gap-2 px-2 text-sm text-muted">
              <span>Made by {manifest.author} · Version {manifest.version}</span>
              {tool && (
                <button type="button" className="font-medium text-danger hover:underline" disabled={working} onClick={() => setRemoving(true)}>
                  Remove {manifest.name}
                </button>
              )}
            </footer>
          </div>
        </div>
      </div>
      {asking && <AddSheet {...asking} onClose={() => setAsking(null)} onAdded={() => router.push(`/tool/${id}`)} />}
      {removing && tool && (
        <RemoveSheet
          tool={tool}
          onClose={() => setRemoving(false)}
          onRemoved={() => {
            setRemoving(false);
            router.push("/tools");
          }}
        />
      )}
      {store.error && !tool && <p className="mt-4 text-center text-muted">{errorMessage(store.error)}</p>}
    </Page>
  );
}
