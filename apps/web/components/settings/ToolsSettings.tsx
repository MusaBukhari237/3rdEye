"use client";

import Link from "next/link";
import { LoadError, Loading } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { useToolActions, useTools } from "@/lib/tools";
import { ToolCover } from "../tools/ToolAbout";
import { ToolSettingsForm } from "../tools/ToolSettingsForm";

/** Your tools: on or off, the settings they care most about, and the rest one tap away. */
export function ToolsSettings() {
  const { tools, ready, error, mutate } = useTools();
  const { enable, busy } = useToolActions();
  return (
    <div className="space-y-3">
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      {!ready && !error && <Loading rows={2} />}
      {ready && tools.length === 0 && <p className="text-muted">Tools give 3rdEye more to look after, like your mail or your calendar.</p>}
      {tools.map((tool) => (
        <section key={tool.id} className="tile p-3">
          <div className="flex items-center gap-3">
            <ToolCover manifest={tool.manifest} className={`size-12 shrink-0 rounded-2xl [&_svg]:size-6 ${tool.enabled ? "" : "opacity-50 grayscale"}`} />
            <Link href={`/tools/${tool.id}`} className="min-w-0 flex-1">
              <h3 className="leading-tight font-medium">{tool.manifest.name}</h3>
              <p className={`truncate text-sm ${tool.problem ? "text-warn" : "text-muted"}`}>{tool.problem || "All its settings"}</p>
            </Link>
            <input type="checkbox" className="switch" aria-label={tool.manifest.name} disabled={busy === tool.id} checked={tool.enabled} onChange={(event) => void enable(tool, event.target.checked)} />
          </div>
          {tool.enabled && tool.manifest.settings?.some((setting) => setting.main) && (
            <div className="mt-2 px-2">
              <ToolSettingsForm tool={tool} main />
            </div>
          )}
        </section>
      ))}
      <Link className="btn btn-primary" href="/tools">
        Add tools
      </Link>
    </div>
  );
}
