"use client";

import type { MailAccount, MailAccountInput } from "@thirdeye/contract";
import { type FormEvent, useState } from "react";
import useSWR from "swr";
import { MailIcon, PlusIcon } from "@/components/icons";
import { useToast } from "@/components/Toast";
import { LoadError, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { KEYS, useNow, useSettings } from "@/lib/hooks";
import { mailHint } from "@/lib/mail";
import { formatWhen } from "@/lib/time";

function AddAccount({ onAdded, onCancel }: { onAdded: (account: MailAccount) => void; onCancel?: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [label, setLabel] = useState("");
  const [manual, setManual] = useState(false);
  const [host, setHost] = useState("");
  const [port, setPort] = useState("993");
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const hint = mailHint(email);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem("");
    const input: MailAccountInput = {
      email: email.trim(),
      // Google shows app passwords in groups of four; the spaces are not part of them.
      password: hint?.groups ? password.replace(/\s+/g, "") : password,
      ...(label.trim() ? { label: label.trim() } : {}),
      ...(manual && host.trim() ? { host: host.trim(), port: Number(port) || 993 } : {}),
      ...(manual && username.trim() ? { username: username.trim() } : {}),
    };
    try {
      const account = await api<MailAccount>("/mail/accounts", { method: "POST", body: input });
      setPassword("");
      onAdded(account);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="tile space-y-3 p-4">
      <label className="block">
        <span className="label">Email address</span>
        <input
          className="field"
          type="email"
          required
          autoComplete="off"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
            setProblem("");
          }}
        />
      </label>
      {hint && (
        <p className="rounded-2xl bg-accent-soft px-4 py-3 text-sm">
          {hint.text}{" "}
          {hint.url && (
            <a href={hint.url} target="_blank" rel="noopener noreferrer" className="font-medium text-accent underline underline-offset-2">
              {hint.link}
            </a>
          )}
        </p>
      )}
      <label className="block">
        <span className="label">{hint?.password ?? "Password"}</span>
        <input
          className="field"
          type="password"
          required
          autoComplete="off"
          data-1p-ignore
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
            setProblem("");
          }}
        />
      </label>
      <label className="block">
        <span className="label">What to call it (optional)</span>
        <input className="field" placeholder="Work" maxLength={60} value={label} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <button type="button" className="btn btn-quiet -ml-3 px-3" aria-expanded={manual} onClick={() => setManual(!manual)}>
        {manual ? "Find the server for me" : "Set the server by hand"}
      </button>
      {manual && (
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <label className="block">
            <span className="label">IMAP server</span>
            <input className="field" placeholder="mail.example.com" value={host} onChange={(event) => setHost(event.target.value)} />
          </label>
          <label className="block">
            <span className="label">Port</span>
            <input className="field" inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value)} />
          </label>
          <label className="col-span-2 block">
            <span className="label">Username, if it isn’t the address</span>
            <input className="field" autoComplete="off" value={username} onChange={(event) => setUsername(event.target.value)} />
          </label>
        </div>
      )}
      {problem && (
        <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm break-words text-danger">
          {problem}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className="btn btn-primary min-h-12 flex-1" disabled={busy || !email.trim() || !password}>
          {busy && <Spinner />}
          {busy ? "Checking the login" : "Connect"}
        </button>
        {onCancel && (
          <button type="button" className="btn min-h-12" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** Inboxes the agents may read. Nothing is ever sent, moved, deleted or marked as read. */
export function Mail() {
  const { data, error, mutate } = useSWR<MailAccount[]>(KEYS.mail);
  const { timezone } = useSettings();
  const toast = useToast();
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  async function remove(account: MailAccount) {
    try {
      await api(`/mail/accounts/${encodeURIComponent(account.id)}`, { method: "DELETE" });
      await mutate((list) => list?.filter((a) => a.id !== account.id), { revalidate: true });
    } catch (cause) {
      toast({ message: `Not removed. ${errorMessage(cause)}`, tone: "error" });
    } finally {
      setRemoving(null);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Your agents can read these inboxes. They can’t send, delete or mark anything as read.</p>
      {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
      <ul className="space-y-2">
        {data?.map((account) => (
          <li key={account.id} className="tile flex flex-wrap items-center gap-3 p-3">
            <span className={`grid size-10 shrink-0 place-items-center rounded-2xl ${account.status === "ok" ? "bg-lime text-black" : "bg-danger-soft text-danger"}`}>
              <MailIcon width={19} height={19} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{account.label || account.email}</span>
              <span className={`block text-sm break-words ${account.status === "ok" ? "text-muted" : "text-danger"}`}>
                {account.status === "error"
                  ? account.error
                  : [account.label ? account.email : "", account.last_checked ? `Checked ${formatWhen(account.last_checked, timezone, now)}` : "Connected"].filter(Boolean).join(", ")}
              </span>
            </span>
            {removing === account.id ? (
              <span className="flex gap-2">
                <button type="button" className="btn px-4" onClick={() => setRemoving(null)}>
                  Keep
                </button>
                <button type="button" className="btn btn-danger-solid px-4" onClick={() => void remove(account)}>
                  Remove
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-quiet px-3" aria-label={`Remove ${account.email}`} onClick={() => setRemoving(account.id)}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {data && (adding || data.length === 0) ? (
        <AddAccount
          onCancel={data.length ? () => setAdding(false) : undefined}
          onAdded={(account) => {
            setAdding(false);
            toast({ message: `Connected ${account.email}` });
            void mutate((list) => [...(list ?? []).filter((a) => a.id !== account.id), account], { revalidate: true });
          }}
        />
      ) : (
        data && (
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            <PlusIcon width={17} height={17} /> Add another
          </button>
        )
      )}
    </div>
  );
}
