"use client";

import type { ReactNode } from "react";

/**
 * Full-width page. On wide screens the title shares the top line with the floating nav,
 * so the content can start right below it.
 */
export function Page({
  title,
  aside,
  narrow = false,
  fill,
  children,
}: {
  title: ReactNode;
  aside?: ReactNode;
  /** Reading and form pages keep a comfortable width. */
  narrow?: boolean;
  /** The page doesn't scroll; what is in it does. "pills" keeps clear of the bottom row, "full" goes to the edge. */
  fill?: "pills" | "full";
  children: ReactNode;
}) {
  return (
    <div
      className={`page-top mx-auto w-full max-w-[160rem] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] md:px-5 md:pt-24 xl:pt-4 ${
        fill ? `flex h-dvh flex-col pb-[calc(5.75rem+env(safe-area-inset-bottom))] ${fill === "full" ? "md:pb-5" : "md:pb-24"}` : "pb-44 md:pb-32"
      }`}
    >
      <header className="mb-3 flex shrink-0 items-center max-md:min-h-13 max-md:pr-40 md:mb-4 xl:h-19">
        {/* In glass like the other corners: the wallpaper behind it can be any colour. */}
        <div className="page-title float min-w-0 rounded-[1.75rem] px-4 py-2 md:px-5 xl:max-w-[calc(50vw_-_var(--nav-w,36rem)/2_-_2.5rem)]">
          <h1 className="truncate text-xl leading-tight font-medium tracking-tight max-md:text-lg md:text-2xl">{title}</h1>
          {aside && <div className="truncate text-sm leading-tight text-muted">{aside}</div>}
        </div>
      </header>
      {narrow ? <div className="mx-auto w-full max-w-3xl">{children}</div> : children}
    </div>
  );
}

export function Spinner({ className = "size-4" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`}
    />
  );
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-2">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="card h-16 animate-pulse" />
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-3xl border border-dashed border-line px-4 py-8 text-center text-muted">{children}</p>;
}

/** Something went wrong, said calmly: what happened, then what to do. Red is kept for things that are lost. */
export function Note({ title, detail, children }: { title: ReactNode; detail?: ReactNode; children?: ReactNode }) {
  return (
    <div role="status" className="note mb-3">
      <span className="note-dot" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-snug">{title}</p>
        {detail && <p className="mt-0.5 text-sm leading-snug text-muted">{detail}</p>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function LoadError({ onRetry, message }: { onRetry: () => void; message?: string }) {
  const away = !message || /reach|fetch|network|failed to|offline|timed? ?out|502|503|504/i.test(message);
  return (
    <Note title={away ? "Can’t reach 3rdEye right now" : "This didn’t load"} detail={away ? "It tries again by itself. Your things are safe." : message}>
      <button type="button" className="btn min-h-10" onClick={onRetry}>
        Try again
      </button>
    </Note>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 gap-1 rounded-full bg-surface-2 p-1" style={{ boxShadow: "var(--well)" }}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`inline-flex min-h-10 min-w-0 flex-auto items-center justify-center gap-2 truncate rounded-full px-4 text-sm font-medium transition-colors ${
            value === option.value ? "bg-ink text-ink-fg shadow-md" : "text-muted hover:text-fg"
          }`}
        >
          {option.icon}
          <span className={option.icon ? "max-sm:sr-only" : "truncate"}>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Section({
  title,
  count,
  tone,
  children,
}: {
  title: string;
  count?: number;
  tone?: "danger";
  children: ReactNode;
}) {
  return (
    <section className="mt-6">
      <h2 className={`mb-2.5 flex items-center gap-2 px-1 text-lg font-medium ${tone === "danger" ? "text-danger" : ""}`}>
        <span className="min-w-0 truncate">{title}</span>
        {count !== undefined && <span className="chip">{count}</span>}
      </h2>
      {children}
    </section>
  );
}
