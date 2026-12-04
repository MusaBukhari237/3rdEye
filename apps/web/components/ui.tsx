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
  children,
}: {
  title: ReactNode;
  aside?: ReactNode;
  /** Reading and form pages keep a comfortable width. */
  narrow?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-[160rem] px-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-44 md:px-5 md:pt-24 md:pb-32 xl:pt-4">
      <header className="mb-3 flex items-center max-md:min-h-13 max-md:pr-49 md:mb-4 xl:h-19">
        {/* In glass like the other corners: the wallpaper behind it can be any colour. */}
        <div className="float min-w-0 rounded-[1.75rem] px-4 py-2 md:px-5 xl:max-w-[calc(50vw-16.25rem)]">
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

export function LoadError({ onRetry, message }: { onRetry: () => void; message?: string }) {
  return (
    <div role="alert" className="card mb-3 flex items-center justify-between gap-3 rounded-3xl bg-danger-soft p-3 pl-5">
      <span className="min-w-0 text-sm text-danger">Couldn’t load. {message}</span>
      <button type="button" className="btn shrink-0" onClick={onRetry}>
        Retry
      </button>
    </div>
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
          className={`inline-flex min-h-10 min-w-0 flex-1 items-center justify-center gap-2 truncate rounded-full px-4 text-sm font-medium transition-colors ${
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
