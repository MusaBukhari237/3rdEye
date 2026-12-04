// Look settings shared by the server-rendered page and the browser.

export type Theme = "dark" | "light" | "system";

export interface Wallpaper {
  id: string;
  name: string;
  tone: "dark" | "light";
}

export const WALLPAPERS: Wallpaper[] = [
  { id: "ribbon-dark", name: "Night ribbon", tone: "dark" },
  { id: "aurora-dark", name: "Neon haze", tone: "dark" },
  { id: "blue-hour", name: "Blue hour", tone: "dark" },
  { id: "fold", name: "Fold", tone: "dark" },
  { id: "ribbon-light", name: "Day ribbon", tone: "light" },
  { id: "cloudline", name: "Cloudline", tone: "light" },
  { id: "shoal", name: "Shoal", tone: "light" },
  { id: "porcelain", name: "Porcelain", tone: "light" },
];

export const SCALE = { min: 80, max: 130, step: 5 } as const;

export interface Prefs {
  theme: Theme;
  /** Wallpaper per tone, so switching theme keeps both choices. */
  dark: string;
  light: string;
  scale: number;
}

export const DEFAULT_PREFS: Prefs = { theme: "dark", dark: "ribbon-dark", light: "ribbon-light", scale: 100 };
export const KEY = "thirdeye-look";

/** Runs before the first paint (see app/layout.tsx), so it has to stand alone. */
export const PREFS_SCRIPT = `(function(){try{var p=Object.assign(${JSON.stringify(DEFAULT_PREFS)},JSON.parse(localStorage.getItem("${KEY}")||"{}"));}catch(e){p=${JSON.stringify(DEFAULT_PREFS)}}
var t=p.theme==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):p.theme;var r=document.documentElement;r.dataset.theme=t;r.style.setProperty("--ui",String(p.scale/100));r.style.setProperty("--wall","url(/wall/"+p[t]+".webp)");})()`;
