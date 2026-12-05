"use client";

import type { AgentsState } from "@thirdeye/contract/agents";
import type { RoutineInput, Thumb as ThumbData } from "@thirdeye/contract/live";
import type { StoreTool } from "@thirdeye/contract/tools";
import { type CSSProperties, type FormEvent, type ReactNode, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, errorMessage } from "@/lib/api";
import { useSettings } from "@/lib/hooks";
import { addTool, CATEGORIES, sourceOf } from "@/lib/tools";
import { Accounts } from "../settings/Accounts";
import { CheckIcon, CloseIcon, PlusIcon } from "../icons";
import { NavIcon } from "../NavIcon";
import { Thumb, tintOf } from "../Thumb";
import { ToolCover } from "../tools/ToolAbout";
import { useToast } from "../Toast";
import { Segmented, Spinner } from "../ui";

export interface StepProps {
  next: () => void;
}

export function StepHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="rise mx-auto max-w-2xl text-center">
      <h1 className="text-4xl leading-[1.05] font-medium tracking-tight text-balance md:text-5xl">{title}</h1>
      {children && <p className="mt-3 text-lg leading-snug text-pretty text-fg/80">{children}</p>}
    </header>
  );
}

/** A small picture card, as they look in the app. */
function Sample({ thumb, title, detail, style, className = "" }: { thumb: ThumbData; title: string; detail: string; style?: CSSProperties; className?: string }) {
  return (
    <div className={`pic flex flex-col justify-end rounded-[1.75rem] ${className}`} style={{ "--a": tintOf(thumb), ...style } as CSSProperties}>
      <Thumb thumb={thumb} clear="bottom" />
      <div className="p-4 text-left">
        <p className="leading-snug font-medium">{title}</p>
        <p className="mt-0.5 text-sm leading-snug text-white/85">{detail}</p>
      </div>
    </div>
  );
}

const SAMPLES: [ThumbData, string, string][] = [
  [{ kind: "message", app: "whatsapp", from: "Sara", text: "Did you send the price list?", at: "Tue" }, "Sara is waiting for prices", "Since Tuesday. The file is ready."],
  [{ kind: "art", name: "study" }, "Networks quiz on Friday", "Chapters 4 to 6. You stopped at 5."],
  [{ kind: "big", text: "3 days", label: "until the domain runs out", tint: "#c2476b" }, "Renew the domain", "The shop goes offline without it."],
  [{ kind: "logos", from: "notion", to: "google sheets" }, "Move the client list", "You promised the team this week."],
];

export function Welcome({ next }: StepProps) {
  const { data: settings, mutate } = useSettings();
  const toast = useToast();
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const value = name ?? settings?.["owner.name"] ?? "";

  async function go(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      await mutate(api("/settings", { method: "PUT", body: { "owner.name": value.trim(), timezone } }), { populateCache: true, revalidate: false });
      next();
    } catch (error) {
      toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
      setBusy(false);
    }
  }

  return (
    <div className="start-welcome">
      <div aria-hidden="true" className="start-samples">
        {SAMPLES.map(([thumb, title, detail], i) => (
          <Sample key={title} thumb={thumb} title={title} detail={detail} className="start-sample" style={{ "--n": i } as CSSProperties} />
        ))}
      </div>
      <div className="rise relative mx-auto max-w-xl text-center">
        <h1 className="text-5xl leading-[0.98] font-medium tracking-tight text-balance md:text-7xl">You forget. It doesn&apos;t.</h1>
        <p className="mx-auto mt-5 max-w-md text-lg leading-snug text-pretty text-fg/80">
          3rdEye remembers what you were doing, what is waiting and what comes next, and shows it to you in one look.
        </p>
        <form onSubmit={go} className="float mx-auto mt-8 flex max-w-md items-center gap-2 rounded-full p-2 pl-6">
          <input
            autoFocus
            className="min-h-12 min-w-0 flex-1 bg-transparent text-lg! outline-none"
            placeholder="What should I call you?"
            aria-label="Your name"
            autoComplete="given-name"
            maxLength={100}
            value={value}
            onChange={(event) => setName(event.target.value)}
          />
          <button type="submit" className="btn btn-primary min-h-12 px-6" disabled={busy}>
            {busy && <Spinner />} Start
          </button>
        </form>
        <p className="mt-4 text-sm text-muted">Everything stays with you, on your own computer. It takes about three minutes.</p>
      </div>
    </div>
  );
}

const THINKS = { chat: "thinking", image: "pictures", voice: "listening" } as const;

export function Ai(_props: StepProps) {
  const { data } = useSWR<AgentsState>("/agents");
  const named = (id: string | null | undefined) => data?.models.find((model) => model.id === id)?.name;
  const uses = (Object.keys(THINKS) as (keyof typeof THINKS)[]).flatMap((role) => {
    const model = named(data?.roles[role]?.model);
    return model ? [`${model} for ${THINKS[role]}`] : [];
  });
  return (
    <>
      <StepHead title="Bring the AI you already have">3rdEye thinks with your own Claude, ChatGPT or Gemini. Connect one to begin, more if you like.</StepHead>
      <div className="rise card mx-auto mt-8 w-full max-w-3xl rounded-[2.25rem] p-4 md:p-6" style={{ "--i": 2 } as CSSProperties}>
        <Accounts compact />
      </div>
      <p className="mt-5 min-h-6 text-center text-muted" aria-live="polite">
        {uses.length ? `I'll use ${uses.join(", ").replace(/, ([^,]*)$/, " and $1")}. You can change that any time.` : "You can also look around first and connect one later."}
      </p>
    </>
  );
}

export function Pictures({ next }: StepProps) {
  const { data: agents } = useSWR<AgentsState>("/agents");
  const { data: settings, mutate } = useSettings();
  const toast = useToast();
  const canDraw = agents?.features.image ?? false;
  const choice = settings?.["auto.images"];

  async function choose(value: "on" | "off") {
    try {
      await mutate(api("/settings", { method: "PUT", body: { "auto.images": value } }), { populateCache: true, revalidate: false });
      next();
    } catch (error) {
      toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
    }
  }

  const options = [
    {
      value: "on" as const,
      title: "Make pictures for me",
      detail: canDraw
        ? "When a picture of its own would help you remember, 3rdEye makes one. It uses a little of your AI plan."
        : "Needs an AI that can draw, such as Codex with a ChatGPT plan. Go back and connect one to use this.",
      thumb: { kind: "art", name: "launch" } as ThumbData,
      disabled: !canDraw,
    },
    {
      value: "off" as const,
      title: "Use the free ones",
      detail: "Logos, messages, charts and 28 built-in scenes. They cost nothing and look good too.",
      thumb: { kind: "logos", from: "gmail", to: "whatsapp" } as ThumbData,
      disabled: false,
    },
  ];
  return (
    <>
      <StepHead title="Pictures make you remember">Every to-do gets one, so you know what it is before you read a word.</StepHead>
      <div className="mx-auto mt-8 grid w-full max-w-4xl gap-4 md:grid-cols-2">
        {options.map((option, i) => (
          <button
            key={option.value}
            type="button"
            disabled={option.disabled}
            onClick={() => void choose(option.value)}
            className="start-choice rise card"
            data-picked={choice === option.value ? "" : undefined}
            style={{ "--i": i + 1 } as CSSProperties}
          >
            <span className="relative isolate block aspect-[16/9] w-full overflow-hidden rounded-[1.5rem]">
              <Thumb thumb={option.thumb} />
            </span>
            <span className="block p-3 pt-4">
              <span className="block text-xl font-medium">{option.title}</span>
              <span className="mt-1 block text-muted">{option.detail}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

const EVERY = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
] as const;
type Every = (typeof EVERY)[number]["value"];

const IDEAS: [title: string, why: string, every: Every, art: string][] = [
  ["Clear my inbox", "So nothing important hides in there", "daily", "email"],
  ["Answer waiting messages", "People stop asking when you stay quiet", "daily", "chat"],
  ["Plan tomorrow", "Three lines are enough", "daily", "writing"],
  ["Move for 20 minutes", "A walk counts", "daily", "health"],
  ["Look at my week", "What worked, what is stuck, what is next", "weekly", "idea"],
  ["Pay bills", "Before they remind you", "monthly", "bill"],
  ["Back up my work", "You will be glad once a year", "weekly", "server"],
  ["Study", "A little, often", "weekdays", "study"],
];

/** The repeat rule 3rdEye stores, counted from today. */
export function repeatRule(every: Every, now = new Date()): string {
  if (every === "weekly") return `weekly:${["sun", "mon", "tue", "wed", "thu", "fri", "sat"][now.getDay()]}`;
  if (every === "monthly") return `monthly:${now.getDate()}`;
  return every;
}

export function Routines({ next }: StepProps) {
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const [list, setList] = useState<{ title: string; why: string; every: Every }[]>([]);
  const [text, setText] = useState("");
  const [every, setEvery] = useState<Every>("daily");
  const [busy, setBusy] = useState(false);
  const has = (title: string) => list.some((item) => item.title === title);

  const add = (event: FormEvent) => {
    event.preventDefault();
    const title = text.trim();
    if (title && !has(title)) setList((all) => [...all, { title, why: "", every }]);
    setText("");
  };

  async function save() {
    if (!list.length) return next();
    setBusy(true);
    const items: RoutineInput[] = list.map((item) => ({ title: item.title, why: item.why, repeat: repeatRule(item.every) }));
    try {
      await api("/import/routines", { method: "POST", body: { items } });
      void mutate((key) => typeof key === "string" && /^\/(todos|today)/.test(key));
      next();
    } catch (error) {
      toast({ message: `Not saved. ${errorMessage(error)}`, tone: "error" });
      setBusy(false);
    }
  }

  return (
    <>
      <StepHead title="What do you do again and again?">Pick a few. They come back by themselves, so you never have to think of them.</StepHead>
      <ul className="mx-auto mt-8 grid w-full max-w-5xl grid-cols-2 gap-3 md:grid-cols-4">
        {IDEAS.map(([title, why, when, art], i) => {
          const on = has(title);
          return (
            <li key={title} className="rise" style={{ "--i": i } as CSSProperties}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => setList((all) => (on ? all.filter((item) => item.title !== title) : [...all, { title, why, every: when }]))}
                className="pic pic-lift start-idea"
                style={{ "--a": tintOf({ kind: "art", name: art }) } as CSSProperties}
              >
                <Thumb thumb={{ kind: "art", name: art }} clear="bottom" />
                <span className="start-tick">{on && <CheckIcon width={16} height={16} strokeWidth={3} />}</span>
                <span className="p-3.5 text-left">
                  <span className="block leading-snug font-medium">{title}</span>
                  <span className="block text-sm text-white/85">{EVERY.find((option) => option.value === when)!.label}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <form onSubmit={add} className="float rise mx-auto mt-5 flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-[1.75rem] p-2 pl-5 sm:rounded-full">
        <input className="min-h-11 min-w-40 flex-1 bg-transparent outline-none" placeholder="Something of your own" aria-label="Something you do regularly" value={text} onChange={(event) => setText(event.target.value)} />
        <select className="field w-auto rounded-full" aria-label="How often" value={every} onChange={(event) => setEvery(event.target.value as Every)}>
          {EVERY.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <button type="submit" className="btn size-11 px-0" aria-label="Add" disabled={!text.trim()}>
          <PlusIcon width={19} height={19} />
        </button>
      </form>
      {list.some((item) => !IDEAS.some(([title]) => title === item.title)) && (
        <ul className="mx-auto mt-3 flex max-w-2xl flex-wrap justify-center gap-2">
          {list
            .filter((item) => !IDEAS.some(([title]) => title === item.title))
            .map((item) => (
              <li key={item.title} className="float flex min-h-11 items-center gap-1 rounded-full pl-4 text-sm">
                {item.title}
                <button type="button" className="icon-btn size-10" aria-label={`Remove ${item.title}`} onClick={() => setList((all) => all.filter((other) => other !== item))}>
                  <CloseIcon width={14} height={14} />
                </button>
              </li>
            ))}
        </ul>
      )}
      <div className="mt-6 text-center">
        <button type="button" className="btn btn-primary min-h-13 px-8" disabled={busy} onClick={() => void save()}>
          {busy && <Spinner />} {list.length ? `Add ${list.length === 1 ? "it" : `these ${list.length}`}` : "Nothing for now"}
        </button>
      </div>
    </>
  );
}

export function Tools({ next }: StepProps) {
  const store = useSWR<StoreTool[]>("/store");
  const toast = useToast();
  const { mutate } = useSWRConfig();
  const [picked, setPicked] = useState<string[]>([]);
  const [kind, setKind] = useState<"all" | keyof typeof CATEGORIES>("all");
  const [busy, setBusy] = useState(false);
  const shown = (store.data ?? []).filter((tool) => kind === "all" || tool.manifest.category === kind);
  const kinds = [...new Set((store.data ?? []).map((tool) => tool.manifest.category))];

  async function add() {
    if (!picked.length) return next();
    setBusy(true);
    const chosen = (store.data ?? []).filter((tool) => picked.includes(tool.id));
    const results = await Promise.allSettled(chosen.map((tool) => addTool(sourceOf(tool))));
    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) toast({ message: `${failed} ${failed === 1 ? "tool wasn't" : "tools weren't"} added. You can try again under Tools.`, tone: "error" });
    void mutate("/tools");
    next();
  }

  return (
    <>
      <StepHead title="Give it more to look after">Each tool adds its own page and helps with every heartbeat. You set them up later, one by one.</StepHead>
      {kinds.length > 2 && (
        <div className="float mx-auto mt-6 w-fit max-w-full overflow-x-auto rounded-full">
          <Segmented label="Show" value={kind} onChange={setKind} options={[{ value: "all", label: "All" }, ...kinds.map((value) => ({ value, label: CATEGORIES[value] }))]} />
        </div>
      )}
      <ul className="mx-auto mt-6 grid w-full max-w-5xl gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {shown.map((tool, i) => {
          const on = picked.includes(tool.id) || tool.installed;
          return (
            <li key={tool.id} className="rise" style={{ "--i": i } as CSSProperties}>
              <button
                type="button"
                aria-pressed={on}
                disabled={tool.installed}
                onClick={() => setPicked((ids) => (on ? ids.filter((id) => id !== tool.id) : [...ids, tool.id]))}
                className="pic pic-lift start-idea start-tool"
                style={{ "--a": tool.manifest.tint } as CSSProperties}
              >
                {tool.cover_url ? <Thumb thumb={{ kind: "image", url: tool.cover_url, tint: tool.manifest.tint }} clear="bottom" /> : <ToolCover manifest={tool.manifest} className="absolute! inset-0" />}
                <span className="start-tick">{on && <CheckIcon width={16} height={16} strokeWidth={3} />}</span>
                <span className="p-3.5 text-left">
                  <span className="flex items-center gap-2 leading-snug font-medium">
                    <NavIcon name={tool.manifest.icon} width={17} height={17} /> {tool.manifest.name}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-sm leading-snug text-white/85">{tool.manifest.tagline}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {store.error && <p className="mt-8 text-center text-muted">The store didn&apos;t open. You can add tools later.</p>}
      <div className="mt-7 text-center">
        <button type="button" className="btn btn-primary min-h-13 px-8" disabled={busy} onClick={() => void add()}>
          {busy && <Spinner />} {picked.length ? `Add ${picked.length === 1 ? "it" : `these ${picked.length}`}` : "Not now"}
        </button>
      </div>
    </>
  );
}
