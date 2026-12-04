"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { CloseIcon } from "./icons";

export interface ToastOptions {
  message: string;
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
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-4 md:bottom-6"
    >
      {active &&
        toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === "error" ? "alert" : "status"}
            className={`pointer-events-auto flex w-full max-w-sm items-center gap-1 rounded-2xl py-1 pr-1 pl-4 text-sm shadow-lg ${
              toast.tone === "error" ? "bg-danger text-surface" : "bg-fg text-bg"
            }`}
          >
            <span className="min-w-0 flex-1 break-words py-2">{toast.message}</span>
            {toast.actionLabel && (
              <button
                type="button"
                className="min-h-11 shrink-0 rounded-xl px-3 font-bold underline underline-offset-4"
                onClick={() => {
                  dismiss(toast.id);
                  toast.onAction?.();
                }}
              >
                {toast.actionLabel}
              </button>
            )}
            <button type="button" aria-label="Dismiss" className="grid size-11 shrink-0 place-items-center" onClick={() => dismiss(toast.id)}>
              <CloseIcon width={18} height={18} />
            </button>
          </div>
        ))}
    </div>
  );
}
