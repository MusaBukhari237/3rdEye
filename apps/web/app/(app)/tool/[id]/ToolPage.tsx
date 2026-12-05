"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { SettingsIcon } from "@/components/icons";
import { ToolFrame } from "@/components/tools/ToolFrame";
import { Loading, Page } from "@/components/ui";
import { useTools } from "@/lib/tools";

/** A tool's own page. It fills the space; our title, navigation and bottom row stay on top of it. */
export function ToolPage({ id }: { id: string }) {
  const { tools, ready } = useTools();
  const params = useSearchParams();
  const router = useRouter();
  const tool = tools.find((item) => item.id === id);
  const setup = !!tool?.manifest.setup && (tool.needs_setup || params.get("setup") === "1");

  if (!tool || !tool.enabled) {
    return (
      <Page title={tool?.manifest.name ?? <span className="inline-block h-6 w-28 animate-pulse rounded-full bg-surface-2 align-middle" aria-label="Loading" />}>
        {ready ? (
          <div className="card mx-auto mt-16 max-w-md p-8 text-center">
            <p className="text-xl font-medium">{tool ? `${tool.manifest.name} is off` : "You don't have this tool"}</p>
            <Link href={`/tools/${id}`} className="btn btn-primary mt-4">
              {tool ? "Switch it on" : "Have a look at it"}
            </Link>
          </div>
        ) : (
          <Loading rows={3} />
        )}
      </Page>
    );
  }
  const { manifest } = tool;
  const entry = setup ? manifest.setup!.entry : manifest.page?.entry;
  return (
    <div className="relative h-dvh overflow-hidden">
      {entry ? <ToolFrame key={entry} tool={tool} entry={entry} title={manifest.name} onSetupDone={() => router.replace(`/tool/${id}`)} /> : <p className="grid h-full place-items-center text-muted">{manifest.name} works in the background.</p>}
      <header className="tool-head pointer-events-none absolute top-[max(0.75rem,env(safe-area-inset-top))] left-3 z-10 flex items-center md:top-24 md:left-5 xl:top-4 xl:h-19">
        <div className="page-title float pointer-events-auto flex max-w-[calc(100vw-10.5rem)] items-center gap-1 rounded-[1.75rem] md:max-w-none xl:max-w-[calc(50vw_-_var(--nav-w,36rem)/2_-_2.25rem)] py-1.5 pr-1.5 pl-5">
          <div className="min-w-0 pr-2">
            <h1 className="truncate text-xl leading-tight font-medium tracking-tight md:text-2xl">{manifest.name}</h1>
            <p className="max-w-64 truncate text-sm leading-tight text-muted">{tool.problem || (setup ? "Setting up" : tool.status_line || manifest.tagline)}</p>
          </div>
          <Link href={`/tools/${id}`} className="icon-btn" aria-label={`About ${manifest.name} and its settings`} title="About and settings">
            <SettingsIcon width={19} height={19} />
          </Link>
        </div>
      </header>
    </div>
  );
}
