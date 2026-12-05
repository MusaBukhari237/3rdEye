"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { CloseIcon } from "./icons";

export interface ToastOptions {
  message: string;
  /** More words under it, at most two lines. */
  detail?: string;
  actionLabel?: string;
  onAction?: () => void;
  tone?: "error";
}

type Toast = ToastOptions & { id: number };

interface ToastContext {
  show: (options: ToastOptions) => void;
  dismiss: (id: number) => void;
  toasts: Toast[];
  layers: string[];
  addLayer: (id: string) => () => void;
}

const Context = createContext<ToastContext | null>(null);

function useToastContext() {
  const context = useContext(Context);
  if (!context) throw new Error("ToastProvider is missing");
  return context;
}

export const useToast = () => useToastContext().show;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [layers, setLayers] = useState<string[]>([]);
  const nextId = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (options: ToastOptions) => {
      const id = ++nextId.current;
      setToasts((list) => [...list.slice(-1), { ...options, id }]);
      timers.current.set(id, setTimeout(() => dismiss(id), 6000));
    },
    [dismiss],
  );

  const addLayer = useCallback((id: string) => {
    setLayers((list) => [...list, id]);
    return () => setLayers((list) => list.filter((layer) => layer !== id));
  }, []);

  const value = useMemo(() => ({ show, dismiss, toasts, layers, addLayer }), [show, dismiss, toasts, layers, addLayer]);

  return (
    <Context.Provider value={value}>
      {children}
      <ToastViewport layer={null} />
    </Context.Provider>
  );
}

/**
 * A modal dialog covers the rest of the page, so each open sheet shows the toasts itself.
 */
export function ToastLayer() {
  const id = useId();
  const { addLayer } = useToastContext();
  useEffect(() => addLayer(id), [addLayer, id]);
  return <ToastViewport layer={id} />;
}

function ToastViewport({ layer }: { layer: string | null }) {
  const { toasts, dismiss, layers } = useToastContext();
  const active = (layers.at(-1) ?? null) === layer;
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-4 md:bottom-23"
    >
      {active &&
        toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            className={`toast pointer-events-auto flex w-fit max-w-[min(34rem,100%)] items-center gap-1 rounded-[1.75rem] py-1.5 pr-1.5 pl-5 ${toast.tone === "error" ? "bg-[#c4153f] text-white" : "bg-ink text-ink-fg"}`}
          >
            <span className="min-w-0 flex-1 py-1.5 wrap-anywhere">
              <span className="line-clamp-3 font-medium">{toast.message}</span>
              {toast.detail && <span className="line-clamp-2 text-sm opacity-75">{toast.detail}</span>}
            </span>
            {toast.actionLabel && (
              <button
                type="button"
                className="ml-3 min-h-11 shrink-0 rounded-full bg-current/12 px-5 text-sm font-medium"
                onClick={() => {
                  dismiss(toast.id);
                  toast.onAction?.();
                }}
              >
                {toast.actionLabel}
              </button>
            )}
            <button type="button" aria-label="Dismiss" className="grid size-11 shrink-0 place-items-center rounded-full opacity-70 hover:opacity-100" onClick={() => dismiss(toast.id)}>
              <CloseIcon width={18} height={18} />
            </button>
          </div>
        ))}
    </div>
  );
}
