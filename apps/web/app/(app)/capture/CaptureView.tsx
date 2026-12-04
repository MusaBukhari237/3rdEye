"use client";

import type { Capture } from "@thirdeye/contract";
import { type FormEvent, useState } from "react";
import useSWR from "swr";
import { SendIcon } from "@/components/icons";
import { Markdown } from "@/components/Markdown";
import { useToast } from "@/components/Toast";
import { Empty, Loading, LoadError, Page, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { KEYS, useNow, useSettings } from "@/lib/hooks";
import { detectKind, toUrl } from "@/lib/links";
import { formatWhen } from "@/lib/time";

const STATUS: Record<Capture["status"], { label: string; className: string }> = {
  new: { label: "Brain is on it…", className: "bg-accent-soft! text-accent!" },
  processed: { label: "Processed", className: "text-ok!" },
  dismissed: { label: "Dismissed", className: "" },
};

export function CaptureView() {
  const { data, error, mutate } = useSWR<Capture[]>(KEYS.captures, {
    // While Brain is still working on something, check back often.
    refreshInterval: (list) => (list?.some((c) => c.status === "new") ? 4_000 : 30_000),
  });
  const { timezone } = useSettings();
  const toast = useToast();
  const now = useNow();
  const [content, setContent] = useState("");
  const [sending, setSending] = useState(false);

  const text = content.trim();
  const kind = detectKind(text);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    if (!text || sending) return;
    setSending(true);
    try {
      const saved = await api<Capture>("/captures", { method: "POST", body: { kind, content: text } });
      setContent("");
      await mutate((list) => [saved, ...(list ?? []).filter((c) => c.id !== saved.id)], { revalidate: true });
    } catch (cause) {
      // The text stays in the box so nothing is lost.
      toast({ message: `Not sent. ${errorMessage(cause)}`, tone: "error" });
    } finally {
      setSending(false);
    }
  }

  const recent = data
    ? [...data].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50)
    : [];

  return (
    <Page title="Capture" aside="Throw anything in. Brain sorts it out.">
      <div className="@container"><div className="grid items-start gap-4 @4xl:grid-cols-[26rem_1fr]">
      <form onSubmit={send} className="card p-4 @4xl:sticky @4xl:top-28">
        <textarea
          className="field min-h-44 resize-y rounded-3xl p-4 text-lg"
          placeholder="Tell your brain something…"
          aria-label="Tell your brain something"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) void send();
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <span className="chip" aria-live="polite" style={{ visibility: text ? "visible" : "hidden" }}>
            {kind === "link" ? "Link" : "Text"}
          </span>
          <button type="submit" className="btn btn-primary min-h-12 min-w-32" disabled={!text || sending}>
            {sending ? <Spinner /> : <SendIcon width={18} height={18} />}
            Send
          </button>
        </div>
      </form>

      <section aria-label="Recent">
        {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
        {!data && !error && <Loading />}
        {data && recent.length === 0 && <Empty>Nothing captured yet.</Empty>}
        {recent.length > 0 && (
          <ul className="gap-4 @3xl:columns-2">
            {recent.map((capture) => {
              const href = capture.kind === "link" ? toUrl(capture.content) : null;
              return (
                <li key={capture.id} className="card mb-3 break-inside-avoid p-4 @3xl:mb-4">
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="line-clamp-3 min-h-10 py-2 break-all text-accent underline">
                      {capture.content}
                    </a>
                  ) : (
                    <p className="line-clamp-6 break-words whitespace-pre-wrap">{capture.content}</p>
                  )}
                  <div className="mt-2 flex items-center gap-2 text-xs text-muted">
                    <span className={`chip ${STATUS[capture.status]?.className ?? ""}`}>
                      {STATUS[capture.status]?.label ?? capture.status}
                    </span>
                    <span>{formatWhen(capture.created_at, timezone, now)}</span>
                  </div>
                  {capture.note && (
                    <div className="mt-2 rounded-xl bg-surface-2 px-3 py-2 text-sm">
                      <Markdown>{capture.note}</Markdown>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      </div></div>
    </Page>
  );
}
