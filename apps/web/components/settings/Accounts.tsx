"use client";

import type { AgentsState, Connection, ConnectionType, Job } from "@thirdeye/contract/agents";
import { type FormEvent, useCallback, useState } from "react";
import useSWR from "swr";
import { api, errorMessage } from "@/lib/api";
import { ConnectionMark } from "../ConnectionMark";
import { CheckIcon, DotsIcon, ExternalIcon, PencilIcon, PlusIcon, RepeatIcon, SparkIcon, TrashIcon } from "../icons";
import { Menu, MenuItem } from "../Menu";
import { Sheet } from "../Sheet";
import { useToast } from "../Toast";
import { Loading, LoadError, Spinner } from "../ui";
import { JobPanel } from "./JobPanel";

const at = (id: string) => `/agents/connections/${encodeURIComponent(id)}`;

const STATE: Record<Connection["status"], string> = {
  checking: "Having a look",
  ready: "Connected",
  signed_out: "Not signed in",
  not_installed: "Not installed",
  error: "Has a problem",
};

type Act = (key: string, work: () => Promise<unknown>) => Promise<boolean>;

/** One connected account: who, what it brings, and the one thing it needs if it needs something. */
function Account({ account, type, models, busy, act, onJob, onEdit }: { account: Connection; type?: ConnectionType; models: string[]; busy: string; act: Act; onJob: (job: Job) => void; onEdit: () => void }) {
  const toast = useToast();
  const working = busy === account.id;
  const good = account.enabled && account.status === "ready";
  const begin = (step: "install" | "signin") => act(account.id, async () => onJob(await api<Job>(`${at(account.id)}/${step}`, { method: "POST" })));
  const items: [typeof CheckIcon, string, () => void, boolean?][] = [
    ...(good
      ? [[
          SparkIcon,
          "Try it",
          () =>
            void act(account.id, async () => {
              const result = await api<{ ok: boolean; ms: number; error?: string }>(`${at(account.id)}/test`, { method: "POST" });
              if (!result.ok) throw new Error(result.error || "It didn't answer.");
              toast({ message: `${account.label} answered in ${(result.ms / 1000).toFixed(1)} seconds.` });
            }),
        ] as [typeof CheckIcon, string, () => void]]
      : []),
    [PencilIcon, type?.style === "cli" ? "Rename" : "Change name, key or address", onEdit],
    [CheckIcon, account.enabled ? "Switch off for now" : "Switch on", () => void act(account.id, () => api(at(account.id), { method: "PATCH", body: { enabled: !account.enabled } }))],
    ...(good && type?.style === "cli" ? [[RepeatIcon, "Sign out", () => void act(account.id, () => api(`${at(account.id)}/signout`, { method: "POST" }))] as [typeof CheckIcon, string, () => void]] : []),
    [TrashIcon, "Remove from 3rdEye", () => void act(account.id, () => api(at(account.id), { method: "DELETE" })), true],
  ];

  return (
    <li className="account" data-good={good ? "" : undefined}>
      <span className={account.enabled ? "" : "opacity-40 grayscale"}>
        <ConnectionMark kind={account.kind} size={48} />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-lg leading-tight font-medium">{account.label || type?.name}</p>
        <p className="mt-0.5 flex min-w-0 items-center gap-2 text-sm text-muted">
          <span className="account-dot" data-state={account.enabled ? account.status : "off"} />
          <span className="truncate" title={account.detail || models.join(", ")}>
            {!account.enabled ? "Off" : good ? account.account || models.slice(0, 3).join(", ") + (models.length > 3 ? ` and ${models.length - 3} more` : "") : account.status === "error" ? account.detail : STATE[account.status]}
          </span>
        </p>
        {good && account.detail && (
          // Reset times and things it can't do, said out loud instead of hidden in a tooltip.
          <p className={`mt-1 text-sm leading-snug ${account.retry_at && account.retry_at > new Date().toISOString() ? "text-warn" : "text-muted"}`}>{account.detail}</p>
        )}
      </div>
      {working ? (
        <Spinner className="size-5 text-accent" />
      ) : account.enabled && account.status === "not_installed" ? (
        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => void begin("install")}>
          Install
        </button>
      ) : account.enabled && type?.style === "cli" && (account.status === "signed_out" || account.status === "error") ? (
        <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => void begin("signin")}>
          Sign in
        </button>
      ) : null}
      <Menu label={`More for ${account.label}`} trigger={<DotsIcon width={20} height={20} />} width="w-64" disabled={working}>
        {(close) =>
          items.map(([Icon, label, go, danger]) => (
            <MenuItem
              key={label}
              danger={danger}
              onClick={() => {
                close();
                go();
              }}
            >
              <Icon width={18} height={18} /> {label}
            </MenuItem>
          ))
        }
      </Menu>
    </li>
  );
}

/** Name, key and address. For a new account, or to change one. */
function Details({ type, account, onClose, onSave }: { type: ConnectionType; account: Connection | null; onClose: () => void; onSave: (body: Record<string, string>) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body: Record<string, string> = {};
    for (const key of ["label", "key", "base_url"]) {
      const value = String(form.get(key) ?? "").trim();
      if (value || (account && key === "base_url" && form.has(key))) body[key] = value;
    }
    setBusy(true);
    setProblem("");
    try {
      await onSave(body);
      onClose();
    } catch (error) {
      setProblem(errorMessage(error));
      setBusy(false);
    }
  }
  return (
    <Sheet label={account ? account.label : `Connect ${type.name}`} onClose={onClose} width="30rem">
      <form onSubmit={submit} className="space-y-4">
        <div className="flex items-center gap-4">
          <ConnectionMark kind={type.kind} size={56} />
          <p className="min-w-0 flex-1 text-muted">{type.blurb}</p>
        </div>
        {(type.style === "key" || type.kind === "custom") && (
          <label className="block">
            <span className="label">{account ? "New key (leave empty to keep the old one)" : "Key"}</span>
            <input className="field" name="key" type="password" autoComplete="off" spellCheck={false} data-autofocus required={!account && type.style === "key"} />
          </label>
        )}
        {type.style === "url" && (
          <label className="block">
            <span className="label">Address</span>
            <input className="field" name="base_url" type="url" data-autofocus required defaultValue={account?.base_url || (type.kind === "ollama" ? "http://localhost:11434" : "")} placeholder="https://" />
          </label>
        )}
        <label className="block">
          <span className="label">What you call it</span>
          <input className="field" name="label" defaultValue={account?.label} placeholder={type.name} maxLength={120} />
        </label>
        {problem && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm text-danger">
            {problem}
          </p>
        )}
        <div className="flex items-center gap-3">
          {type.url && (
            <a className="mr-auto inline-flex items-center gap-1 text-sm text-accent underline underline-offset-3" href={type.url} target="_blank" rel="noreferrer">
              {type.style === "key" ? "Where do I get a key?" : `About ${type.name}`} <ExternalIcon width={13} height={13} />
            </a>
          )}
          <button className="btn btn-primary ml-auto min-w-28" disabled={busy}>
            {busy && <Spinner />} {account ? "Save" : "Connect"}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

/** AI accounts: what is connected, and everything that can be. Used in Settings and in the first run (compact). */
export function Accounts({ compact = false }: { compact?: boolean }) {
  const { data, error, mutate } = useSWR<AgentsState>("/agents");
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [job, setJob] = useState<Job | null>(null);
  const [form, setForm] = useState<{ type: ConnectionType; account: Connection | null } | null>(null);
  const [all, setAll] = useState(false);

  const act: Act = async (key, work) => {
    setBusy(key);
    try {
      await work();
      return true;
    } catch (cause) {
      toast({ message: errorMessage(cause), tone: "error" });
      return false;
    } finally {
      setBusy("");
      void mutate();
    }
  };
  const settled = useCallback(() => void mutate(), [mutate]);

  if (error) return <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />;
  if (!data) return <Loading rows={2} />;

  /** Programs need no form: add, then install or sign in, whichever is missing. */
  const add = (type: ConnectionType) => {
    if (type.style !== "cli") return setForm({ type, account: null });
    void act(type.kind, async () => {
      const made = await api<Connection>("/agents/connections", { method: "POST", body: { kind: type.kind } });
      setJob(await api<Job>(`${at(made.id)}/${made.status === "not_installed" || !type.installed ? "install" : "signin"}`, { method: "POST" }));
    });
  };

  const connections = [...data.connections].sort((a, b) => Number(b.status === "ready" && b.enabled) - Number(a.status === "ready" && a.enabled));
  const has = (kind: string) => data.connections.some((connection) => connection.kind === kind);
  const types = data.types.filter((type) => !has(type.kind) || type.multiple).sort((a, b) => Number(has(a.kind)) - Number(has(b.kind)) || Number(b.recommended) - Number(a.recommended));
  const first = compact ? 4 : 6;
  const shown = all ? types : types.slice(0, first);

  return (
    <div className="space-y-6">
      {connections.length > 0 && (
        <ul className={`grid gap-3 ${compact ? "md:grid-cols-2" : "xl:grid-cols-2"}`}>
          {connections.map((account) => (
            <Account
              key={account.id}
              account={account}
              type={data.types.find((type) => type.kind === account.kind)}
              models={data.models.filter((model) => model.connection_id === account.id && !/^default/i.test(model.name)).map((model) => model.name)}
              busy={busy}
              act={act}
              onJob={setJob}
              onEdit={() => {
                const type = data.types.find((t) => t.kind === account.kind);
                if (type) setForm({ type, account });
              }}
            />
          ))}
        </ul>
      )}
      {job && <JobPanel key={job.id} initial={job} onSettled={settled} onClose={() => setJob(null)} />}

      <section aria-label="Add another">
        <div className="mb-2 flex min-h-10 items-center justify-between gap-3">
          <h3 className="font-medium">{connections.length ? "Add another" : "Connect your first one"}</h3>
          <button type="button" className="btn btn-quiet min-h-10 px-3" disabled={!!busy} onClick={() => void act("look", () => api("/agents/refresh", { method: "POST" }))}>
            {busy === "look" ? <Spinner /> : <RepeatIcon width={16} height={16} />} Look again
          </button>
        </div>
        <ul className="account-types">
          {shown.map((type) => (
            <li key={type.kind}>
              <button type="button" className="account-type" disabled={!!busy} onClick={() => add(type)}>
                <ConnectionMark kind={type.kind} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{has(type.kind) ? `Another ${type.name}` : type.name}</span>
                  <span className="line-clamp-2 block text-sm leading-snug text-muted">{type.blurb}</span>
                </span>
                {busy === type.kind ? <Spinner /> : <PlusIcon width={18} height={18} className="shrink-0 text-muted" />}
              </button>
            </li>
          ))}
        </ul>
        {types.length > first && (
          <button type="button" className="btn btn-quiet mt-2 w-full" onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${types.length - first} more`}
          </button>
        )}
      </section>

      {form && (
        <Details
          {...form}
          onClose={() => setForm(null)}
          onSave={async (body) => {
            await api(form.account ? at(form.account.id) : "/agents/connections", { method: form.account ? "PATCH" : "POST", body: form.account ? body : { kind: form.type.kind, ...body } });
            await mutate();
          }}
        />
      )}
    </div>
  );
}

export default Accounts;
