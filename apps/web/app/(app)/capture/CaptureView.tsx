"use client";

import { useEffect, useMemo, useState } from "react";
import { CaptureCard } from "@/components/capture/CaptureCard";
import { Catcher } from "@/components/capture/Catcher";
import { CloseIcon } from "@/components/icons";
import { LoadError, Page, Segmented } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { needsOwner, sortCaptures, useCaptures } from "@/lib/captures";
import { useVisible } from "@/lib/chat";

const EMPTY = {
  all: "Nothing here yet. Try the microphone.",
  needs: "Nothing needs you. Nice.",
  done: "Nothing finished yet.",
} as const;

export function CaptureView() {
  const captures = useCaptures();
  const { data, error, mutate } = captures;
  const [filter, setFilter] = useState<keyof typeof EMPTY>("all");
  const [picked, setPicked] = useState<string[]>([]);

  const list = useMemo(() => sortCaptures(data ?? []), [data]);
  const needs = list.filter(needsOwner).length;
  const shown = useMemo(
    () => list.filter((c) => (filter === "all" ? c.status !== "dismissed" : filter === "needs" ? needsOwner(c) : c.status === "done" || c.status === "dismissed")),
    [list, filter],
  );
  const visible = useMemo(() => shown.slice(0, 40).map((c) => ({ kind: "capture" as const, id: c.id, title: c.title || c.content.slice(0, 80) })), [shown]);
  useVisible("capture", "Capture", visible);

  // Something picked may have been deleted elsewhere.
  useEffect(() => {
    if (data) setPicked((ids) => ids.filter((id) => data.some((c) => c.id === id)));
  }, [data]);
  const pick = (id: string) => setPicked((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]));

  return (
    <Page title="Capture" aside={needs ? `${needs} ${needs === 1 ? "needs" : "need"} you` : "Throw it in, get on with your day"}>
      <div className="capture-page">
        <Catcher captures={captures} />
        <section aria-label="Your captures" className="flex min-h-0 min-w-0 flex-col">
          <div className="mb-3 flex shrink-0">
            {picked.length > 0 ? (
              <div className="float flex items-center gap-1 rounded-full p-1 pl-5 text-sm" role="toolbar" aria-label="Picked captures">
                {picked.length} picked
                <button type="button" className="btn btn-quiet px-3 text-accent!" disabled={picked.length < 2} onClick={async () => (await captures.merge(picked)) && setPicked([])}>
                  Join into one
                </button>
                <button
                  type="button"
                  className="btn btn-quiet px-3 text-danger!"
                  onClick={async () => {
                    for (const id of picked) await captures.remove(id);
                  }}
                >
                  Delete
                </button>
                <button type="button" className="icon-btn" aria-label="Stop picking" onClick={() => setPicked([])}>
                  <CloseIcon width={17} height={17} />
                </button>
              </div>
            ) : (
              <div className="float rounded-full">
                <Segmented
                  label="Show"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: "all", label: "All" },
                    { value: "needs", label: needs ? `Needs you (${needs})` : "Needs you" },
                    { value: "done", label: "Done" },
                  ]}
                />
              </div>
            )}
          </div>
          {error && <LoadError message={errorMessage(error)} onRetry={() => void mutate()} />}
          {shown.length > 0 && (
            <ul className="capture-list">
              {shown.map((capture) => (
                <CaptureCard key={capture.id} capture={capture} captures={captures} picked={picked.includes(capture.id)} picking={picked.length > 0} onPick={() => pick(capture.id)} />
              ))}
            </ul>
          )}
          {data && shown.length === 0 && (
            <div className="grid flex-1 place-items-center p-8 text-center">
              <p className="float rounded-3xl px-6 py-4 text-muted">{EMPTY[filter]}</p>
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
