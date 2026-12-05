"use client";

import type { InstalledTool, ToolManifest } from "@thirdeye/contract/tools";
import { useState } from "react";
import { formatSize, type Inspection, PERMISSION, type ToolSource, useToolActions } from "@/lib/tools";
import { CheckIcon, ShieldIcon } from "../icons";
import { Markdown } from "../Markdown";
import { NavIcon } from "../NavIcon";
import { Sheet } from "../Sheet";
import { Thumb, tintStyle } from "../Thumb";
import { Spinner } from "../ui";

/** The picture at the top of a tool: its cover, or its icon on its own colour. */
export function ToolCover({ manifest, cover, className = "" }: { manifest: ToolManifest; cover?: string; className?: string }) {
  return (
    <span className={`relative isolate block overflow-hidden ${className}`} style={tintStyle(manifest.tint)}>
      {cover ? (
        <Thumb thumb={{ kind: "image", url: cover, tint: manifest.tint }} />
      ) : (
        <span className="tool-cover">
          <NavIcon name={manifest.icon} width={44} height={44} strokeWidth={1.5} />
        </span>
      )}
    </span>
  );
}

export function Permissions({ manifest }: { manifest: ToolManifest }) {
  const list = [...manifest.permissions].sort((a, b) => Number(!!PERMISSION[b]?.care) - Number(!!PERMISSION[a]?.care));
  return (
    <ul className="space-y-1.5">
      {list.map((permission) => (
        <li key={permission} className="flex items-start gap-2.5">
          {PERMISSION[permission]?.care ? <ShieldIcon width={18} height={18} className="mt-0.5 shrink-0 text-warn" /> : <CheckIcon width={18} height={18} className="mt-0.5 shrink-0 text-muted" />}
          <span className={PERMISSION[permission]?.care ? "font-medium" : ""}>{PERMISSION[permission]?.text ?? permission}</span>
        </li>
      ))}
      {list.length === 0 && <li className="text-muted">Nothing of yours.</li>}
    </ul>
  );
}

/** Before adding something from outside: what it is, what it may do, and an honest word about trust. */
export function AddSheet({ source, found, onClose, onAdded }: { source: ToolSource; found: Inspection; onClose: () => void; onAdded: (id: string) => void }) {
  const { add, busy } = useToolActions();
  const { manifest } = found;
  return (
    <Sheet
      label={`Add ${manifest.name}?`}
      onClose={onClose}
      width="32rem"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onClose}>
            Not now
          </button>
          <button type="button" className="btn btn-primary min-w-32" disabled={!!busy} onClick={async () => (await add(manifest.id, source, found)) && onAdded(manifest.id)}>
            {busy && <Spinner />} Add it
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-4">
          <ToolCover manifest={manifest} className="size-20 shrink-0 rounded-3xl" />
          <div className="min-w-0">
            <p className="text-lg leading-tight font-medium">{manifest.tagline}</p>
            <p className="mt-1 text-sm text-muted">
              By {manifest.author}, {formatSize(found.size)}
            </p>
          </div>
        </div>
        <section>
          <h3 className="mb-2 font-medium">It can</h3>
          <Permissions manifest={manifest} />
        </section>
        {found.warnings.map((warning) => (
          <p key={warning} className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {warning}
          </p>
        ))}
        {manifest.server && (
          <p className="rounded-2xl bg-surface-2 px-4 py-3 text-sm text-muted">
            This tool is a small program that runs on your computer. 3rdEye keeps it in its own corner, but only add it if you trust who made it.
          </p>
        )}
      </div>
    </Sheet>
  );
}

/** Taking a tool away, with the choice to keep what it knows. */
export function RemoveSheet({ tool, onClose, onRemoved }: { tool: InstalledTool; onClose: () => void; onRemoved: () => void }) {
  const { remove, busy } = useToolActions();
  const [forget, setForget] = useState(false);
  return (
    <Sheet label={`Remove ${tool.manifest.name}?`} onClose={onClose} width="26rem">
      <p className="mb-4 text-muted">Its page, its cards and its work in the background go away. To-dos and notes it made stay.</p>
      <label className="mb-5 flex min-h-11 cursor-pointer items-center justify-between gap-4">
        <span>Also forget its settings and data</span>
        <input type="checkbox" className="switch" checked={forget} onChange={() => setForget(!forget)} />
      </label>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={onClose}>
          Keep it
        </button>
        <button type="button" className="btn btn-danger-solid" disabled={!!busy} onClick={async () => (await remove(tool, forget ? "delete" : "keep")) && onRemoved()}>
          {busy && <Spinner />} Remove
        </button>
      </div>
    </Sheet>
  );
}

export const About = ({ manifest }: { manifest: ToolManifest }) => <Markdown>{manifest.about}</Markdown>;
