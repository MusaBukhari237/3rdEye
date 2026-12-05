"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

/** A button with a small panel. Closes on Escape, outside press, or when an item calls close(). */
export function Menu({
  label,
  trigger,
  triggerClass = "icon-btn",
  side = "bottom",
  align = "end",
  width = "w-60",
  disabled,
  children,
}: {
  label: string;
  trigger: ReactNode;
  triggerClass?: string;
  side?: "top" | "bottom";
  align?: "start" | "end";
  width?: string;
  disabled?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    const first =
      panel.current?.querySelector<HTMLElement>("[aria-pressed=true]") ??
      panel.current?.querySelector<HTMLElement>("button, a, input, select");
    first?.focus();
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div
      ref={root}
      className="relative"
      onKeyDown={(event) => {
        if (!open) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const items = [...(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled), a") ?? [])];
          const index = items.indexOf(document.activeElement as HTMLElement);
          if (index < 0) return;
          event.preventDefault();
          items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        disabled={disabled}
        aria-label={label}
        title={label}
        aria-expanded={open}
        className={triggerClass}
        onClick={() => setOpen((value) => !value)}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={panel}
          role="group"
          aria-label={label}
          className={`menu absolute z-40 max-h-[60dvh] max-w-[calc(100vw-2rem)] overflow-y-auto p-1.5 text-fg ${width} ${
            side === "top" ? "bottom-full mb-2" : "top-full mt-2"
          } ${align === "end" ? "right-0" : "left-0"}`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  active,
  danger,
  disabled,
  onClick,
  children,
}: {
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm hover:bg-surface-2 disabled:opacity-40 ${
        active ? "bg-accent-soft font-medium text-accent" : danger ? "text-danger" : ""
      }`}
    >
      {children}
    </button>
  );
}
