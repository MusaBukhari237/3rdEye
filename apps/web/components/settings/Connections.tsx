"use client";

import { PasswordForm } from "./General";

import type { Settings } from "@thirdeye/contract";
import type { McpInfo, McpTarget, Remote } from "@thirdeye/contract/agents";
import { type FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { AppMark } from "../AppMark";
import { CheckIcon, ChevronIcon, EndsIcon, FolderIcon, GlobeIcon, HomeIcon, PhoneIcon, TrashIcon } from "../icons";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { LoadError, Loading, Spinner } from "../ui";
import { phoneCode } from "./qr";

const LOGO: Partial<Record<McpTarget["id"], string>> = { "claude-code": "claude", "claude-desktop": "claude", codex: "openai", antigravity: "googlegemini", "gemini-cli": "googlegemini" };

/** Something to paste elsewhere. A secret stays covered until you look. */
function Copy({ label, value, secret }: { label: string; value: string; secret?: boolean }) {
  const [shown, setShown] = useState(!secret);
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <label className="min-w-0 flex-1">
        <span className="label">{label}</span>
        <input className="field font-mono text-sm" readOnly type={shown ? "text" : "password"} value={value} onFocus={(event) => (setShown(true), event.target.select())} />
      </label>
      <button
        type="button"
        className="btn mt-6 min-w-24"
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => setShown(true),
          )
        }
      >
        {copied ? <CheckIcon width={18} height={18} /> : "Copy"}
      </button>
    </div>
  );
}

/** Your other AI apps read and add to the same memory and to-dos. One click each. */
/** In the desktop app, when 3rdEye runs on another computer: whether this PC sends its AI chats for Loose ends. Changed only from the tray. */
function ChatSharing() {
  const [sharing, setSharing] = useState<{ destination: string | null; enabled: boolean } | null>(null);
  useEffect(() => {
    const invoke = (window as unknown as { __TAURI__?: { core?: { invoke?: (name: string) => Promise<{ destination: string | null; enabled: boolean }> } } }).__TAURI__?.core?.invoke;
    void invoke?.("desktop_chat_sharing").then(setSharing, () => {});
  }, []);
  if (!sharing?.destination) return null;
  return (
    <section className="account" data-good={sharing.enabled ? "" : undefined}>
      <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent"><EndsIcon width={24} height={24} /></span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">AI chats on this computer</p>
        <p className="text-sm text-muted">{sharing.enabled
          ? `Sent to ${sharing.destination.replace(/^https?:\/\//, "")}, so Loose ends sees them.`
          : "Kept here. To let Loose ends see them, click the 3rdEye icon by the clock and choose Send my AI chats."}</p>
      </div>
    </section>
  );
}

export function OtherApps() {
  const { data, error, mutate } = useSWR<McpInfo>("/connect");
  const toast = useToast();
  const [busy, setBusy] = useState("");
  if (error) return <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />;
  if (!data) return <Loading rows={2} />;
  const found = data.targets.filter((target) => target.found || target.connected);
  async function change(targets: McpTarget[], connect: boolean) {
    setBusy(targets.length > 1 ? "all" : targets[0]!.id);
    try {
      for (const target of targets) await mutate(await api<McpInfo>(`/connect/${encodeURIComponent(target.id)}`, { method: connect ? "POST" : "DELETE" }), { revalidate: false });
      if (connect) toast({ message: `${targets.length > 1 ? "They know" : `${targets[0]!.name} knows`} you now. Start a new chat there to notice.` });
    } catch (cause) {
      toast({ message: errorMessage(cause), tone: "error" });
      void mutate();
    } finally {
      setBusy("");
    }
  }
  const open = found.filter((target) => !target.connected);
  return (
    <div className="space-y-5">
      <p className="-mt-2 max-w-2xl text-muted">Let your other AI apps look here first. They see the same memory and to-dos, so you never explain yourself twice.</p>
      {open.length > 1 && (
        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => void change(open, true)}>
          {busy === "all" && <Spinner />} Connect all {open.length}
        </button>
      )}
      <ul className="grid gap-3 xl:grid-cols-2">
        {found.map((target) => (
          <li key={target.id} className="account" data-good={target.connected ? "" : undefined}>
            <AppMark name={LOGO[target.id] ?? target.name} size={48} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg leading-tight font-medium">{target.name}</p>
              <p className="mt-0.5 flex items-center gap-2 text-sm text-muted" title={target.where}>
                <span className="account-dot" data-state={target.connected ? "ready" : "off"} /> {target.connected ? "Knows you" : "On this computer"}
              </p>
            </div>
            <button type="button" className={`btn ${target.connected ? "" : "btn-primary"}`} disabled={!!busy} onClick={() => void change([target], !target.connected)}>
              {busy === target.id && <Spinner />} {target.connected ? "Disconnect" : "Connect"}
            </button>
          </li>
        ))}
      </ul>
      {!found.length && <p className="tile p-5 text-muted">None were found on this computer. You can still connect any app by hand.</p>}
      <details className="tile group px-5 py-2">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-medium">
          Connect another app by hand <ChevronIcon width={18} height={18} className="text-muted transition-transform group-open:rotate-90" />
        </summary>
        <div className="space-y-4 pt-2 pb-4">
          <p className="text-sm text-muted">Any app that can add an MCP server works. Give the secret only to apps you trust: it opens your whole memory.</p>
          <Copy label="Address" value={data.url} />
          <Copy label="Secret" value={data.token} secret />
          {data.commands.map((command) => (
            <Copy key={command.name} label={command.name} value={command.text} secret />
          ))}
        </div>
      </details>
      <ChatSharing />
    </div>
  );
}

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

function Code({ text }: { text: string }) {
  const rows = useMemo(() => phoneCode(text), [text]);
  if (!rows) return null;
  return (
    <svg viewBox="-3 -3 43 43" role="img" aria-label="Scan this with your phone" shapeRendering="crispEdges" className="size-40 shrink-0 rounded-3xl bg-white text-[#0a0e1e]">
      <path fill="currentColor" d={rows.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("")} />
    </svg>
  );
}

/** One way to reach this 3rdEye from a phone, with a code to scan while it is on. */
function Way({ icon, title, text, state, fixed, onChange }: { icon: ReactNode; title: string; text: string; state: Pick<Remote, "status" | "url" | "error" | "qr_text">; fixed?: boolean; onChange?: (on: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const on = state.status === "on";
  const starting = busy || state.status === "starting";
  return (
    <section className="account flex-col items-stretch! p-5!">
      <div className="flex items-start gap-3.5">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg leading-tight font-medium">{title}</h3>
          <p className="mt-0.5 text-sm text-muted">{text}</p>
        </div>
        {!fixed && (
          <button
            type="button"
            role="switch"
            aria-checked={on || starting}
            aria-label={title}
            disabled={busy}
            className="settings-switch"
            onClick={() => {
              setBusy(true);
              void onChange?.(!(on || state.status === "starting")).finally(() => setBusy(false));
            }}
          >
            <span />
          </button>
        )}
      </div>
      {starting && !on && (
        <p className="flex items-center gap-2 text-muted" role="status">
          <Spinner /> Getting it ready
        </p>
      )}
      {state.error && !on && (
        <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
          {state.error}
        </p>
      )}
      {on && (
        <div className="flex flex-wrap items-center gap-5">
          <Code text={state.qr_text || state.url} />
          <div className="min-w-48 flex-1 space-y-3">
            <p>Point your phone&apos;s camera at this, then log in with your password.</p>
            <Copy label="Address" value={state.url} />
          </div>
        </div>
      )}
    </section>
  );
}

export function PhoneSettings() {
  const { data, error, mutate } = useSWR<Remote>("/remote", { refreshInterval: (now) => (now?.status === "starting" || now?.lan?.status === "starting" ? 1500 : 0) });
  const toast = useToast();
  const [install, setInstall] = useState<InstallPrompt | null>(null);
  const [origin, setOrigin] = useState("");
  // Phone access needs a password first; it is set right here, then the way turns on.
  const [needs, setNeeds] = useState<null | (() => Promise<void>)>(null);
  useEffect(() => {
    setOrigin(location.origin);
    const offered = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    window.addEventListener("beforeinstallprompt", offered);
    return () => window.removeEventListener("beforeinstallprompt", offered);
  }, []);
  if (error) return <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />;
  if (!data) return <Loading rows={2} />;
  const change = (method?: "lan") => async (on: boolean) => {
    try {
      await api(`/remote/${on ? "start" : "stop"}`, { method: "POST", ...(method ? { body: { method } } : {}) });
    } catch (cause) {
      if (on && /password/i.test(errorMessage(cause))) setNeeds(() => () => change(method)(true));
      else toast({ message: errorMessage(cause), tone: "error" });
    }
    await mutate();
  };
  return (
    <div className="space-y-3">
      <p className="-mt-2 mb-5 max-w-2xl text-muted">Open 3rdEye on your phone and put it on the home screen. It works like an app, with notifications.</p>
      {data.needed ? (
        <>
          {data.lan && <Way icon={<HomeIcon />} title="At home" text="Your phone has to be on the same Wi-Fi." state={data.lan} onChange={change("lan")} />}
          <Way icon={<GlobeIcon />} title="Everywhere" text="A private link that works from anywhere while this computer is on." state={data} onChange={change()} />
        </>
      ) : (
        origin && <Way icon={<PhoneIcon />} title="On your phone" text="This 3rdEye is already online." state={{ status: "on", url: origin, error: "" }} fixed />
      )}
      {needs && (
        <Sheet label="Choose a password first" onClose={() => setNeeds(null)} width="28rem">
          <PasswordForm onDone={() => { const retry = needs; setNeeds(null); void retry(); }} />
        </Sheet>
      )}
      <section className="tile p-5">
        <h3 className="mb-3 text-lg font-medium">Put it on the home screen</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <p>
            <b className="font-medium">iPhone</b>
            <span className="block text-muted">In Safari, tap Share, then Add to Home Screen.</span>
          </p>
          <p>
            <b className="font-medium">Android</b>
            <span className="block text-muted">In Chrome, open the menu, then Install app.</span>
          </p>
        </div>
        {install && (
          <button type="button" className="btn btn-primary mt-4" onClick={() => void install.prompt().finally(() => setInstall(null))}>
            Install it here
          </button>
        )}
      </section>
    </div>
  );
}

export function DataSettings() {
  const [reset, setReset] = useState(false);
  return (
    <div className="space-y-3">
      <section className="account">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
          <FolderIcon width={24} height={24} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg leading-tight font-medium">Take it with you</h3>
          <p className="text-sm text-muted">Everything in one zip: to-dos, notes, chats, captures and files, readable without 3rdEye.</p>
        </div>
        <a className="btn btn-primary" href="/api/proxy/export" download>
          Download
        </a>
      </section>
      <p className="tile p-5 text-muted">Your data is only on the computer or server that runs 3rdEye. Your notes are plain text files, so any notes app can open them.</p>
      <section className="account">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-danger-soft text-danger">
          <TrashIcon width={22} height={22} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-lg leading-tight font-medium">Start over</h3>
          <p className="text-sm text-muted">An empty 3rdEye. A backup is kept on this computer first.</p>
        </div>
        <button type="button" className="btn btn-danger" onClick={() => setReset(true)}>
          Start over
        </button>
      </section>
      {reset && <StartOver onClose={() => setReset(false)} />}
    </div>
  );
}

function StartOver({ onClose }: { onClose: () => void }) {
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const sure = word.trim().toLowerCase() === "start over";
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!sure || busy) return;
    setBusy(true);
    setProblem("");
    try {
      await api("/reset", { method: "POST", body: { confirm: "start over" } });
      // It starts again by itself. That takes a second or two.
      for (let i = 0; i < 40; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const settings = await api<Settings>("/settings").catch(() => null);
        if (settings && !settings.onboarding?.done) return location.assign("/start");
      }
      throw new Error("It takes longer than usual. Open 3rdEye again in a minute.");
    } catch (cause) {
      setProblem(errorMessage(cause));
      setBusy(false);
    }
  }
  return (
    <Sheet label="Start over?" onClose={onClose} width="28rem">
      <form className="space-y-4" onSubmit={submit}>
        <p>Your to-dos, notes, captures, chats and tools go. Your AI accounts, connected apps, password and look stay. A backup is saved first.</p>
        <label className="block">
          <span className="label">Type “start over” to be sure</span>
          <input className="field" data-autofocus autoComplete="off" value={word} onChange={(event) => setWord(event.target.value)} />
        </label>
        {problem && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {problem}
          </p>
        )}
        <button className="btn btn-danger-solid w-full" disabled={busy || !sure}>
          {busy && <Spinner />} Clear it and start over
        </button>
      </form>
    </Sheet>
  );
}
