"use client";

import type { CoverArt, LibraryItem, LibraryTreeNode } from "@thirdeye/contract";
import Link from "next/link";
import { type CSSProperties, type FormEvent, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { ExternalIcon, SearchIcon } from "@/components/icons";
import { Markdown } from "@/components/Markdown";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { CoverArtwork } from "@/components/todos/TodoPic";
import { Empty, Loading, LoadError, Page, Spinner } from "@/components/ui";
import { api, errorMessage } from "@/lib/api";
import { artCover, guessArt } from "@/lib/cover";
import { KEYS, useUrlSelection } from "@/lib/hooks";
import { browseTree, isActive, UNSORTED } from "@/lib/library";
import { extractUrls } from "@/lib/links";

const STATUS_LABEL: Record<LibraryItem["status"], string> = {
  queued: "Waiting",
  downloading: "Downloading",
  analyzing: "Analyzing",
  filing: "Filing",
  done: "Done",
  failed: "Failed",
};

const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "");

function AddLinks({ onAdded }: { onAdded: (items: LibraryItem[]) => void }) {
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const toast = useToast();
  const urls = extractUrls(value);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!urls.length || sending) return;
    setSending(true);
    try {
      const added = await api<LibraryItem[]>("/library", { method: "POST", body: { urls } });
      setValue("");
      onAdded(added);
    } catch (error) {
      toast({ message: `Not added. ${errorMessage(error)}`, tone: "error" });
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <textarea
        className="field min-h-24 resize-y rounded-3xl"
        placeholder="Paste links, one or many"
        aria-label="Links to add"
        rows={3}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit();
        }}
      />
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="text-sm text-muted" aria-live="polite">
          {value.trim() ? (urls.length ? `${urls.length} ${urls.length === 1 ? "link" : "links"}` : "No links found") : ""}
        </span>
        <button type="submit" className="btn btn-primary min-h-12 min-w-32" disabled={!urls.length || sending}>
          {sending && <Spinner />}
          Add
        </button>
      </div>
    </form>
  );
}

function QueueRow({ item, onRetry }: { item: LibraryItem; onRetry: (id: string) => Promise<void> }) {
  const [retrying, setRetrying] = useState(false);
  const failed = item.status === "failed";
  return (
    <li className="flex items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="block truncate py-2 font-medium">
          {item.title || shortUrl(item.url)}
        </a>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className={`chip ${failed ? "bg-danger-soft! text-danger!" : ""}`}>
            {!failed && <Spinner className="size-3" />}
            {STATUS_LABEL[item.status] ?? item.status}
          </span>
          <span className="truncate">{item.platform}</span>
        </div>
        {failed && item.error && <p className="mt-1 line-clamp-3 text-sm break-words text-danger">{item.error}</p>}
      </div>
      {failed && (
        <button
          type="button"
          className="btn shrink-0"
          disabled={retrying}
          onClick={async () => {
            setRetrying(true);
            await onRetry(item.id);
            setRetrying(false);
          }}
        >
          {retrying && <Spinner />}
          Retry
        </button>
      )}
    </li>
  );
}

const PLATFORM: Record<LibraryItem["platform"], { name: string; art: CoverArt }> = {
  youtube: { name: "YouTube", art: "video" },
  instagram: { name: "Instagram", art: "people" },
  tiktok: { name: "TikTok", art: "launch" },
  web: { name: "Article", art: "reading" },
  pdf: { name: "PDF", art: "document" },
  other: { name: "Link", art: "idea" },
};

function ItemCard({ item, index, onOpen }: { item: LibraryItem; index: number; onOpen: () => void }) {
  const cover = artCover(guessArt(`${item.topic} ${item.category}`) ?? PLATFORM[item.platform]?.art ?? "idea");
  const plain = item.summary.replace(/[*_`#>[\]]/g, "").replace(/\s+/g, " ");
  return (
    <li className="rise" style={{ "--i": Math.min(index, 14) } as CSSProperties}>
      <button type="button" onClick={onOpen} className="pic pic-lift flex h-full min-h-64 w-full flex-col justify-end rounded-[1.75rem] p-4 text-left" style={{ "--a": cover.tint } as CSSProperties}>
        <CoverArtwork cover={cover} hero />
        <span className="line-clamp-3 text-xl leading-tight font-medium">{item.title || shortUrl(item.url)}</span>
        <span className="mt-1.5 line-clamp-2 text-sm leading-snug text-white/90">{plain}</span>
        <span className="mt-2 text-xs text-white/90">
          {PLATFORM[item.platform]?.name ?? item.platform}
          {item.topic && `, ${item.topic}`}
        </span>
      </button>
    </li>
  );
}

function ItemSheet({ item, onClose }: { item: LibraryItem; onClose: () => void }) {
  return (
    <Sheet label={[item.department, item.category, item.topic].filter(Boolean).join(" / ") || "Saved"} onClose={onClose} width="44rem">
      <h2 className="mb-4 text-3xl leading-tight font-medium text-balance">{item.title || shortUrl(item.url)}</h2>
      {item.summary && <Markdown>{item.summary}</Markdown>}
      <div className="mt-6 flex flex-wrap gap-2">
        <a href={item.url} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
          Open the original <ExternalIcon width={16} height={16} />
        </a>
        {item.note_path && (
          <Link href={`/memory?note=${encodeURIComponent(item.note_path)}`} className="btn">
            Open the note
          </Link>
        )}
      </div>
    </Sheet>
  );
}

export function LibraryView() {
  const { selected, open, close } = useUrlSelection("item");
  const [q, setQ] = useState("");
  const [department, setDepartment] = useState<string | null>(null);
  const toast = useToast();
  const library = useSWR<LibraryItem[]>(KEYS.library, {
    // Live status: poll while anything is still being worked on.
    refreshInterval: (items) => (items?.some(isActive) ? 5000 : 0),
  });
  const tree = useSWR<LibraryTreeNode[]>(KEYS.tree);
  const { mutate: refreshTree } = tree;

  const doneCount = library.data?.filter((i) => i.status === "done").length ?? 0;
  useEffect(() => {
    void refreshTree();
  }, [doneCount, refreshTree]);

  const queue = library.data?.filter((i) => i.status !== "done") ?? [];
  const branches = useMemo(() => browseTree(tree.data ?? [], library.data ?? []), [tree.data, library.data]);

  async function retry(id: string) {
    try {
      const item = await api<LibraryItem>(`/library/${encodeURIComponent(id)}/retry`, { method: "POST" });
      await library.mutate((list) => list?.map((i) => (i.id === id ? item : i)), { revalidate: true });
    } catch (error) {
      toast({ message: `Retry failed. ${errorMessage(error)}`, tone: "error" });
    }
  }

  const error = library.error ?? tree.error;

  const all = useMemo(() => branches.flatMap((b) => b.categories.flatMap((c) => c.topics.flatMap((t) => t.items))), [branches]);
  const needle = q.trim().toLowerCase();
  const shown = all.filter(
    (item) =>
      (department === null || (item.department || UNSORTED) === department) &&
      (!needle || [item.title, item.summary, item.topic, item.category].some((part) => part.toLowerCase().includes(needle))),
  );
  const opened = library.data?.find((item) => item.id === selected);

  return (
    <Page title="Library" aside={library.data ? `${doneCount} saved` : null}>
      {error && (
        <LoadError
          message={errorMessage(error)}
          onRetry={() => {
            void library.mutate();
            void tree.mutate();
          }}
        />
      )}
      <div className="@container">
        <div className="grid items-start gap-4 @4xl:grid-cols-[23rem_1fr]">
          <div className="space-y-4">
            <section className="card p-4">
              <h2 className="mb-3 px-1 text-lg font-medium">Save something to learn from</h2>
              <AddLinks
                onAdded={(added) =>
                  void library.mutate((list) => [...added, ...(list ?? []).filter((i) => !added.some((a) => a.id === i.id))], {
                    revalidate: true,
                  })
                }
              />
            </section>
            {queue.length > 0 && (
              <section className="card py-2">
                <h2 className="px-5 pt-2 text-lg font-medium">Being read</h2>
                <ul className="divide-y divide-line">
                  {queue.map((item) => (
                    <QueueRow key={item.id} item={item} onRetry={retry} />
                  ))}
                </ul>
              </section>
            )}
          </div>

          <div className="min-w-0">
            {!library.data && !error && <Loading />}
            {library.data && (
              <>
                <div className="mb-4 flex flex-wrap gap-2">
                  <label className="card flex min-h-13 w-full items-center gap-2 rounded-full! pr-4 pl-4 sm:w-64">
                    <SearchIcon width={19} height={19} className="shrink-0 text-muted" />
                    <span className="sr-only">Search the Library</span>
                    <input className="min-h-11 min-w-0 flex-1 bg-transparent outline-none" placeholder="Find" value={q} onChange={(event) => setQ(event.target.value)} />
                  </label>
                  {branches.length > 1 && (
                    <div role="group" aria-label="Department" className="card no-bar flex max-w-full gap-1 overflow-x-auto rounded-full! p-1">
                      {[null, ...branches.map((b) => b.department)].map((name) => (
                        <button
                          key={name ?? "*"}
                          type="button"
                          aria-pressed={department === name}
                          onClick={() => setDepartment(name)}
                          className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-medium ${department === name ? "bg-ink text-ink-fg" : "text-muted hover:text-fg"}`}
                        >
                          {name ?? "Everything"}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {shown.length === 0 && <Empty>{all.length ? "Nothing matches." : "Finished links show up here, with a summary."}</Empty>}
                <ul className="grid gap-3 @xl:grid-cols-2 @4xl:gap-4 @5xl:grid-cols-3 @[90rem]:grid-cols-4">
                  {shown.map((item, i) => (
                    <ItemCard key={item.id} item={item} index={i} onOpen={() => open(item.id)} />
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      </div>
      {opened && opened.status === "done" && <ItemSheet item={opened} onClose={close} />}
    </Page>
  );
}
