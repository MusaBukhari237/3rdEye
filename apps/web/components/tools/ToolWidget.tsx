"use client";

import type { InstalledTool } from "@thirdeye/contract/tools";
import Link from "next/link";
import { ExternalIcon } from "../icons";
import { NavIcon } from "../NavIcon";
import { ToolFrame } from "./ToolFrame";

/** A tool's card on Today. The card and its heading are ours, the inside is the tool's. */
export function ToolWidget({ tool, widget }: { tool: InstalledTool; widget: NonNullable<InstalledTool["manifest"]["widgets"]>[number] }) {
  return (
    <div className="flex h-full flex-col">
      <Link href={`/tool/${tool.id}`} className="group/widget flex min-h-12 shrink-0 items-center gap-2.5 px-5 pt-4 text-lg font-medium">
        <NavIcon name={tool.manifest.icon} width={20} height={20} className="text-accent" />
        <span className="truncate">{widget.title}</span>
        <ExternalIcon width={15} height={15} className="text-muted opacity-0 transition-opacity group-hover/widget:opacity-100" />
      </Link>
      <div className="relative min-h-0 flex-1">
        <ToolFrame tool={tool} entry={widget.entry} title={widget.title} compact />
      </div>
    </div>
  );
}
