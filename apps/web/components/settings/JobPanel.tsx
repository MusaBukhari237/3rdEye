"use client";

import type { Job } from "@thirdeye/contract/agents";
import { type FormEvent, useEffect, useState } from "react";
import { api, errorMessage } from "@/lib/api";
import { useLive } from "@/lib/live";
import { CheckIcon, ChevronIcon, CloseIcon, ExternalIcon } from "../icons";
import { Spinner } from "../ui";

const isActive = (job: Job) => job.status === "running" || job.status === "waiting";

/** A long step while it happens: what it does now, the page to open, the code to type. */
export function JobPanel({ initial, onSettled, onClose }: { initial: Job; onSettled: () => void; onClose?: () => void }) {
  const [job, setJob] = useState(initial);
  const [input, setInput] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [log, setLog] = useState(false);
  const active = isActive(job);
  const path = `/jobs/${encodeURIComponent(initial.id)}`;

  useLive("job", ({ job: next }) => next.id === initial.id && setJob(next));
  useEffect(() => {
    // It may have moved on between the answer and this panel.
    let here = true;
    api<Job>(path).then(
      (now) => here && setJob((seen) => (seen === initial ? now : seen)),
      (error) => here && setProblem(errorMessage(error)),
    );
    return () => {
      here = false;
    };
  }, [initial, path]);
  useEffect(() => {
    if (!active) onSettled();
  }, [active, onSettled]);

  async function tell(work: () => Promise<unknown>) {
    setBusy(true);
    setProblem("");
    try {
      await work();
      setJob(await api<Job>(path));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  const answer = (event: FormEvent) => {
    event.preventDefault();
    void tell(() => api(`${path}/input`, { method: "POST", body: { text: input } })).then(() => setInput(""));
  };

  const open = /^https?:\/\//.test(job.url) && active;
  const failed = job.status === "failed";
  return (
    <section aria-label={job.title} className="job" data-state={job.status}>
      <header className="flex items-center gap-3.5">
        <span className="job-mark">{active ? <Spinner className="size-5" /> : failed || job.status === "stopped" ? <CloseIcon width={18} height={18} strokeWidth={2.6} /> : <CheckIcon width={20} height={20} strokeWidth={2.8} />}</span>
        <div className="min-w-0 flex-1" role="status">
          <p className="font-medium">{job.title}</p>
          <p className="truncate text-sm text-muted">
            {job.status === "done" ? "Done" : job.status === "stopped" ? "Stopped" : failed ? "Didn't work" : open ? "Finish in your browser, then come back here" : (job.lines.at(-1) ?? "Starting")}
          </p>
        </div>
        {active ? (
          <button type="button" className="btn btn-quiet px-4" disabled={busy} onClick={() => void tell(() => api(path, { method: "DELETE" }))}>
            Cancel
          </button>
        ) : (
          onClose && (
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <CloseIcon width={18} height={18} />
            </button>
          )
        )}
      </header>

      {(open || (job.code && active)) && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {job.code && (
            <button
              type="button"
              className="job-code"
              title="Copy"
              onClick={() =>
                void navigator.clipboard.writeText(job.code).then(
                  () => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1_500);
                  },
                  () => setProblem("Copying isn't allowed here. Select the code instead."),
                )
              }
            >
              <span className="select-all">{job.code}</span>
              <small>{copied ? "Copied" : "Copy"}</small>
            </button>
          )}
          {open && (
            <a className="btn btn-primary min-h-12 px-6" href={job.url} target="_blank" rel="noreferrer">
              Open the sign-in page <ExternalIcon width={16} height={16} />
            </a>
          )}
        </div>
      )}
      {job.asks && active && (
        <form onSubmit={answer} className="mt-4 flex items-end gap-2">
          <label className="min-w-0 flex-1">
            <span className="label">{job.asks}</span>
            <input className="field" autoComplete="off" required value={input} onChange={(event) => setInput(event.target.value)} />
          </label>
          <button className="btn btn-primary" disabled={busy || !input.trim()}>
            Go on
          </button>
        </form>
      )}
      {(problem || job.error) && (
        <p role="alert" className="mt-3 text-sm wrap-anywhere text-danger">
          {problem || job.error}
        </p>
      )}
      {job.lines.length > 1 && (
        <>
          <button type="button" aria-expanded={log} className="mt-2 -ml-1 inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-sm text-muted hover:text-fg" onClick={() => setLog(!log)}>
            <ChevronIcon width={13} height={13} className={`transition-transform ${log ? "rotate-90" : ""}`} /> What it is doing
          </button>
          {log && (
            <ol className="max-h-40 space-y-1 overflow-auto rounded-2xl bg-surface-2 p-3 text-sm wrap-anywhere text-muted">
              {job.lines.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
