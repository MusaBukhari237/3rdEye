"use client";

import type { AgentsState, ModelRole } from "@thirdeye/contract/agents";
import type { ComponentType, SVGProps } from "react";
import { useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, errorMessage } from "@/lib/api";
import { usePageModels } from "@/lib/page-models";
import { ModelPicker } from "../chat/ModelPicker";
import { BrainIcon, ChatIcon, ChevronIcon, FlameIcon, HeartIcon, ImageIcon, MicIcon, PlayIcon, RepeatIcon, SearchIcon, SparkIcon } from "../icons";
import { NavIcon } from "../NavIcon";
import { useToast } from "../Toast";
import { Loading, LoadError } from "../ui";

interface Job {
  role: ModelRole;
  name: string;
  does: string;
  /** What stops when there is no model for it. */
  without: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
}

const JOBS: { title: string; jobs: Job[] }[] = [
  {
    title: "Talking with you",
    jobs: [
      { role: "chat", name: "Chat", does: "The Chat page", without: "You can't chat", Icon: ChatIcon },
      { role: "page", name: "Small box on each page", does: "Quick things at the bottom of Today, To-dos and the rest", without: "The small box only adds to-dos", Icon: SparkIcon },
    ],
  },
  {
    title: "Working by itself",
    jobs: [
      { role: "work", name: "Background work", does: "Heartbeat, captures, memory and tools", without: "Nothing happens in the background", Icon: HeartIcon },
      { role: "quick", name: "Small jobs", does: "Titles and choosing pictures. The cheapest one is fine", without: "Simple titles, built-in pictures", Icon: FlameIcon },
    ],
  },
  {
    title: "Seeing, hearing, drawing",
    jobs: [
      { role: "vision", name: "Looking at pictures", does: "Screenshots, photos and documents", without: "It can't see what you share", Icon: SearchIcon },
      { role: "voice", name: "Listening", does: "Voice notes and recordings", without: "Not set up yet: voice notes are saved, but not turned into words", Icon: MicIcon },
      { role: "video", name: "Watching", does: "Videos", without: "Not set up yet: videos are saved, but not watched", Icon: PlayIcon },
      { role: "image", name: "Drawing", does: "Pictures for your to-dos", without: "To-dos use the free pictures", Icon: ImageIcon },
    ],
  },
  {
    title: "When something fails",
    jobs: [{ role: "fallback", name: "Backup", does: "Takes over when the first choice is down or used up", without: "It waits until the first one works again", Icon: RepeatIcon }],
  },
];

const PAGES = [
  ["today", "Today"],
  ["todos", "To-dos"],
  ["memory", "Memory"],
  ["capture", "Capture"],
] as const;

function PageChoices({ agents }: { agents: AgentsState }) {
  const { models, save } = usePageModels();
  const own = Object.keys(models).length;
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-1 pl-14">
      <button type="button" aria-expanded={open} className="-ml-2 flex min-h-10 items-center gap-1.5 rounded-xl px-2 text-sm text-muted hover:text-fg" onClick={() => setOpen(!open)}>
        <ChevronIcon width={14} height={14} className={`transition-transform ${open ? "rotate-90" : ""}`} />
        {own ? `${own} ${own === 1 ? "page uses its" : "pages use their"} own model` : "Use another one on some pages"}
      </button>
      {open && (
        <ul className="pb-1">
          {PAGES.map(([id, label]) => (
            <li key={id} className="flex min-h-12 items-center gap-3">
              <NavIcon name={id} width={18} height={18} className="text-muted" />
              <span className="min-w-0 flex-1 truncate">{label}</span>
              <ModelPicker agents={agents} role="page" value={models[id]?.model ?? ""} effort={models[id]?.effort ?? ""} onChange={(model, effort) => void save(id, { model, effort })} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One row per job in plain words: what does it, and what would stop without it. */
export function Models() {
  const { data, error, mutate } = useSWR<AgentsState>("/agents");
  const { mutate: refresh } = useSWRConfig();
  const toast = useToast();
  if (error) return <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />;
  if (!data) return <Loading rows={5} />;

  const choose = (role: ModelRole, choice: string, effort: string) =>
    mutate(api<AgentsState>(`/agents/roles/${role}`, { method: "PUT", body: { choice, effort } }), { revalidate: false }).then(
      () => refresh("/settings"),
      (cause) => toast({ message: `Not saved. ${errorMessage(cause)}`, tone: "error" }),
    );

  return (
    <div className="space-y-6">
      <p className="flex items-start gap-3 rounded-2xl bg-accent-soft px-4 py-3 text-sm">
        <BrainIcon width={18} height={18} className="mt-0.5 shrink-0 text-accent" />
        <span>You don&apos;t have to pick anything. “Automatic” always uses the best one you have connected.</span>
      </p>
      {JOBS.map((group) => (
        <section key={group.title}>
          <h3 className="mb-1 text-sm font-medium text-muted">{group.title}</h3>
          <ul className="divide-y divide-line">
            {group.jobs.map(({ role, name, does, without, Icon }) => {
              const pick = data.roles[role];
              const lost = !pick?.model;
              return (
                <li key={role} className="py-2.5">
                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
                    <span className={`grid size-10.5 shrink-0 place-items-center rounded-[0.875rem] ${lost ? "bg-surface-2 text-muted" : "bg-accent-soft text-accent"}`}>
                      <Icon width={20} height={20} />
                    </span>
                    <span className="min-w-40 flex-1">
                      <span className="block font-medium">{name}</span>
                      <span className={`block text-sm ${lost ? "text-warn" : "text-muted"}`}>{lost ? without : does}</span>
                    </span>
                    <ModelPicker agents={data} role={role} allowOff value={pick?.choice ?? ""} effort={pick?.effort} onChange={(choice, effort) => void choose(role, choice, effort)} />
                  </div>
                  {role === "page" && !lost && <PageChoices agents={data} />}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
