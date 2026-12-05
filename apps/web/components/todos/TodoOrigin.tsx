import type { TodoOrigin as Origin } from "@thirdeye/contract";
import { ExternalIcon } from "@/components/icons";

export function TodoOrigin({ origin }: { origin: Origin | null | undefined }) {
  if (!origin?.label) return null;
  const text = /^from\b/i.test(origin.label) ? origin.label : "From " + origin.label;
  const relative = /^\/(?![\/\\])/.test(origin.url);
  const external = /^https?:\/\//i.test(origin.url);
  return relative || external ? <a className="relative z-1 inline-flex min-h-9 max-w-full items-center gap-1 truncate text-xs underline underline-offset-2 pointer-events-auto" href={origin.url}
    target={external ? "_blank" : undefined} rel={external ? "noreferrer" : undefined}>
    <span className="truncate">{text}</span><ExternalIcon width={12} height={12} className="shrink-0" />
  </a> : <span className="inline-block max-w-full truncate text-xs">{text}</span>;
}

