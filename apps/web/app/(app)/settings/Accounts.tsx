"use client";

import type { OAuthStart, ProvidersResponse } from "@thirdeye/contract";
import { type FormEvent, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { ExternalIcon } from "@/components/icons";
import { useToast } from "@/components/Toast";
import { Loading, LoadError, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { KEYS } from "@/lib/hooks";
import { type Account, accounts } from "@/lib/providers";

const providerPath = (id: string) => `/providers/${encodeURIComponent(id)}`;

interface MethodProps {
  account: Account;
  index: number;
  label: string;
  onConnected: () => void;
}

function ApiKey({ account, label, onConnected }: Omit<MethodProps, "index">) {
  const [key, setKey] = useState("");
  const [address, setAddress] = useState(account.baseUrl ?? "");
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const ready = account.asksAddress ? !!address.trim() : !!key.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setSaving(true);
    try {
      await api(`${providerPath(account.id)}/key`, { method: "PUT", body: { ...(key.trim() ? { key: key.trim() } : {}), ...(account.asksAddress ? { base_url: address.trim() } : {}) } });
      setKey("");
      onConnected();
    } catch (error) {
      toast({ message: `Key not saved. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {account.asksAddress && (
        <input
          type="url"
          className="field mb-2"
          placeholder={account.id === "ollama" ? "http://localhost:11434" : "https://example.com/v1"}
          aria-label={`${account.name} address`}
          autoComplete="off"
          spellCheck={false}
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
      )}
      <div className="flex gap-2">
        <input
          type="password"
          className="field"
          placeholder={account.asksAddress ? "Key, if it needs one" : "Paste key"}
          aria-label={`${account.name} ${label}`}
          autoComplete="off"
          data-1p-ignore
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <button type="submit" className="btn shrink-0" disabled={!ready || saving}>
          {saving && <Spinner />}
          Save
        </button>
      </div>
    </form>
  );
}

type Flow =
  | { step: "idle" }
  | { step: "starting" }
  | { step: "open"; start: OAuthStart; busy: boolean; error?: string };

function OAuth({ account, index, label, onConnected }: MethodProps) {
  const [flow, setFlow] = useState<Flow>({ step: "idle" });
  const [code, setCode] = useState("");
  const abort = useRef<AbortController | null>(null);
  const toast = useToast();

  useEffect(() => () => abort.current?.abort(), []);

  async function finish(start: OAuthStart, value?: string) {
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    setFlow({ step: "open", start, busy: true });
    try {
      const result = await api<{ ok: boolean }>(`${providerPath(account.id)}/oauth/finish`, {
        method: "POST",
        body: { method: index, ...(value ? { code: value } : {}) },
        signal: controller.signal,
      });
      if (!result?.ok) throw new Error("Sign-in did not finish.");
      setFlow({ step: "idle" });
      setCode("");
      onConnected();
    } catch (error) {
      if (!controller.signal.aborted) setFlow({ step: "open", start, busy: false, error: errorMessage(error) });
    }
  }

  async function connect() {
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    setFlow({ step: "starting" });
    try {
      const start = await api<OAuthStart>(`${providerPath(account.id)}/oauth/start`, {
        method: "POST",
        body: { method: index },
        signal: controller.signal,
      });
      setFlow({ step: "open", start, busy: false });
      // "auto": the server waits for the sign-in to complete.
      if (start.method === "auto") void finish(start);
    } catch (error) {
      if (controller.signal.aborted) return;
      setFlow({ step: "idle" });
      toast({ message: `Couldn't start sign-in. ${errorMessage(error)}`, tone: "error" });
    }
  }

  if (flow.step !== "open") {
    return (
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-sm font-medium break-words">{label}</span>
        <button type="button" className="btn btn-primary shrink-0" disabled={flow.step === "starting"} onClick={connect}>
          {flow.step === "starting" && <Spinner />}
          Connect
        </button>
      </div>
    );
  }

  const { start, busy, error } = flow;
  const safeUrl = /^https?:\/\//i.test(start.url) ? start.url : null;

  return (
    <div className="space-y-3 rounded-xl bg-surface-2 p-3">
      <span className="block text-sm font-semibold">{label}</span>
      {start.instructions && <p className="text-sm break-words whitespace-pre-wrap select-text">{start.instructions}</p>}
      {safeUrl && (
        <>
          <a href={safeUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary w-full">
            Open sign-in page <ExternalIcon width={16} height={16} />
          </a>
          <p className="text-xs break-all text-muted select-all">{safeUrl}</p>
        </>
      )}
      {start.method === "code" && /localhost|redirect url/i.test(`${start.instructions} ${start.url}`) && (
        <ol className="list-decimal space-y-1 rounded-lg border border-line p-3 pl-7 text-sm">
          <li>Tap <b>Open sign-in page</b> and choose your account.</li>
          <li>
            You'll land on a page that <b>doesn't load</b> (address starts with <code>http://localhost:</code>). That's
            normal.
          </li>
          <li>Copy the <b>whole address</b> from the address bar, paste it below, and tap Finish.</li>
        </ol>
      )}
      {start.method === "code" && (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.trim()) void finish(start, code.trim());
          }}
        >
          <input
            className="field"
            placeholder="Paste the code or the whole localhost address"
            aria-label="Sign-in code"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <button type="submit" className="btn shrink-0" disabled={!code.trim() || busy}>
            {busy && <Spinner />}
            Finish
          </button>
        </form>
      )}
      {start.method === "auto" && busy && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted">
          <Spinner /> Waiting for sign-in…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm break-words text-danger">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        {start.method === "auto" && !busy && (
          <button type="button" className="btn" onClick={() => void finish(start)}>
            Check again
          </button>
        )}
        <button
          type="button"
          className="btn btn-quiet ml-auto"
          onClick={() => {
            abort.current?.abort();
            setFlow({ step: "idle" });
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function AccountCard({ account, onChanged }: { account: Account; onChanged: () => Promise<unknown> }) {
  const [changing, setChanging] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const toast = useToast();

  async function connected() {
    setChanging(false);
    toast({ message: `${account.name} connected` });
    await onChanged();
  }

  async function disconnect() {
    setDisconnecting(true);
    try {
      await api(`${providerPath(account.id)}/auth`, { method: "DELETE" });
      await onChanged();
    } catch (error) {
      toast({ message: `Not disconnected. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setDisconnecting(false);
      setConfirm(false);
    }
  }

  return (
    <li className={`card p-4 ${account.hint ? "border-accent/40" : ""}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate font-bold">{account.name}</h3>
          {account.hint && <p className="text-xs text-muted">{account.hint}</p>}
        </div>
        <span className={`chip shrink-0 ${account.connected ? "text-ok!" : ""}`}>
          {account.connected ? "● Connected" : "Not connected"}
        </span>
      </div>

      {account.connected && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {confirm ? (
            <>
              <span className="mr-auto self-center text-sm font-semibold">Disconnect {account.name}?</span>
              <button type="button" className="btn" onClick={() => setConfirm(false)}>
                Keep
              </button>
              <button type="button" className="btn btn-danger-solid" disabled={disconnecting} onClick={disconnect}>
                {disconnecting && <Spinner />}
                Disconnect
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-quiet" aria-expanded={changing} onClick={() => setChanging(!changing)}>
                {changing ? "Close" : "Change"}
              </button>
              <button type="button" className="btn btn-danger" onClick={() => setConfirm(true)}>
                Disconnect
              </button>
            </>
          )}
        </div>
      )}

      {(!account.connected || changing) && (
        <div className="mt-3 space-y-3">
          {account.methods.map((method, index) =>
            method.type === "oauth" ? (
              <OAuth key={index} account={account} index={index} label={method.label} onConnected={connected} />
            ) : (
              <ApiKey key={index} account={account} label={method.label} onConnected={connected} />
            ),
          )}
        </div>
      )}
    </li>
  );
}

export function Accounts() {
  const { data, error, mutate } = useSWR<ProvidersResponse>(KEYS.providers);
  const [showAll, setShowAll] = useState(false);

  if (!data) return error ? <LoadError message={errorMessage(error)} onRetry={() => void mutate()} /> : <Loading />;

  const all = accounts(data);
  const main = all.filter((a) => a.hint || a.connected);
  const others = all.filter((a) => !a.hint && !a.connected).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <ul className="space-y-2">
        {[...main, ...(showAll ? others : [])].map((account) => (
          <AccountCard key={account.id} account={account} onChanged={() => mutate()} />
        ))}
      </ul>
      {others.length > 0 && (
        <button type="button" className="btn btn-quiet mt-2 w-full" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show fewer" : `More providers (${others.length})`}
        </button>
      )}
    </>
  );
}
