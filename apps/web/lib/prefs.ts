"use client";

// How the app looks on this device: theme, wallpaper and size. Kept in this browser only.

import { useSyncExternalStore } from "react";

import { DEFAULT_PREFS, KEY, type Prefs, SCALE, type Theme, WALLPAPERS } from "./prefs-script";

export * from "./prefs-script";

export function cleanPrefs(value: unknown): Prefs {
  const v = (value && typeof value === "object" ? value : {}) as Partial<Prefs>;
  const wall = (tone: "dark" | "light") =>
    WALLPAPERS.some((w) => w.id === v[tone] && w.tone === tone) ? (v[tone] as string) : DEFAULT_PREFS[tone];
  const scale = Number(v.scale);
  return {
    theme: v.theme === "light" || v.theme === "system" || v.theme === "dark" ? v.theme : DEFAULT_PREFS.theme,
    dark: wall("dark"),
    light: wall("light"),
    scale: Number.isFinite(scale) ? Math.min(SCALE.max, Math.max(SCALE.min, scale)) : 100,
  };
}

let current: Prefs | null = null;
const listeners = new Set<() => void>();

function read(): Prefs {
  if (current) return current;
  try {
    current = cleanPrefs(JSON.parse(localStorage.getItem(KEY) ?? "{}"));
  } catch {
    current = DEFAULT_PREFS;
  }
  return current;
}

export const resolveTheme = (theme: Theme): "dark" | "light" =>
  theme !== "system" ? theme : window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";

function apply(prefs: Prefs) {
  const root = document.documentElement;
  const tone = resolveTheme(prefs.theme);
  root.dataset.theme = tone;
  root.style.setProperty("--ui", String(prefs.scale / 100));
  root.style.setProperty("--wall", `url(/wall/${prefs[tone]}.webp)`);
}

export function setPrefs(patch: Partial<Prefs>) {
  current = cleanPrefs({ ...read(), ...patch });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // private window: the choice lasts until the page closes
  }
  apply(current);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = window.matchMedia("(prefers-color-scheme: light)");
  const system = () => {
    apply(read());
    listener();
  };
  const other = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    current = null;
    system();
  };
  media.addEventListener("change", system);
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", system);
    window.removeEventListener("storage", other);
  };
}

export const usePrefs = () => useSyncExternalStore(subscribe, read, () => DEFAULT_PREFS);
