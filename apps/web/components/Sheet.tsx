"use client";

import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { CloseIcon } from "./icons";
import { ToastLayer } from "./Toast";

/** A modal window built on <dialog>, which handles focus trapping and Escape. Render it only while open. */
export function Sheet({
  label,
  onClose,
  children,
  footer,
  width,
  bare = false,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** CSS width on wide screens. */
  width?: string;
  /** No header and no padding: the content draws everything, including a way to close. */
  bare?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    // showModal focuses the first button; React's autoFocus runs too early to prevent that.
    dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      className="sheet"
      style={width ? ({ "--sheet-w": width } as CSSProperties) : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        // The browser can close it on its own; ignore the event from the effect re-running.
        if (ref.current && !ref.current.open) onClose();
      }}
      onPointerDown={(event) => (downOnBackdrop.current = event.target === ref.current)}
      onClick={(event) => {
        if (downOnBackdrop.current && event.target === ref.current) onClose();
      }}
    >
      {bare ? (
        children
      ) : (
        <>
          <div className="flex shrink-0 items-center justify-between gap-2 py-2 pr-2 pl-5">
            <span className="truncate font-medium">{label}</span>
            <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>
          {footer && (
            <div className="shrink-0 border-t border-line px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">{footer}</div>
          )}
        </>
      )}
      <ToastLayer />
    </dialog>
  );
}
