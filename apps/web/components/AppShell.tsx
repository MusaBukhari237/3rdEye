"use client";

import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSettings } from "@/lib/hooks";
import { LiveRefresh, useLive } from "@/lib/live";
import { setOwnWallpaper, setPrefs, WALLPAPERS } from "@/lib/prefs";
import { useCommand } from "@/lib/shortcuts";
import { Composer } from "./agent/Composer";
import { Notices } from "./Notices";
import { Palette } from "./Palette";
import { ActionCorner, ActivityCorner, HeartCorner } from "./shell/Corners";
import { Nav, PhoneNav, useFirstPage } from "./shell/Nav";
import { VoiceBar } from "./shell/Voice";

/** The six things that are always there: title (each page), navigation, actions, activity, chat box, heart. */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const main = useRef<HTMLElement>(null);
  const [asking, setAsking] = useState(false);
  const [searching, setSearching] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const openBox = useCallback(() => setAsking(true), []);
  const closeBox = useCallback(() => setAsking(false), []);
  const closeSearch = useCallback(() => setSearching(false), []);
  const closeVoice = useCallback(() => setSpeaking(false), []);
  // Chat has its own message box; Settings and the store have nothing to ask about.
  const quiet = /^\/(settings|tools)(\/|$)/.test(pathname);
  const box = !quiet && !pathname.startsWith("/chat");

  // A new 3rdEye starts with the welcome screens.
  const { data: settings } = useSettings();
  const fresh = settings?.onboarding?.done === false;
  useEffect(() => {
    if (fresh) router.replace("/start");
  }, [fresh, router]);

  useFirstPage();
  useLive("look", ({ theme, size, wallpaper }) => {
    const wall = WALLPAPERS.find((item) => item.id === wallpaper);
    setPrefs({ ...(theme ? { theme } : {}), ...(size ? { scale: size } : {}), ...(wall ? { [wall.tone]: wall.id } : {}) });
    if (wall) setOwnWallpaper(wall.tone, "");
  });
  useLive("go", ({ href }) => href.startsWith("/") && !href.startsWith("//") && router.push(href));
  useCommand({ id: "app.search", title: "Search everything", keys: "Ctrl+K", run: () => setSearching((open) => !open) });
  useCommand({ id: "app.voice", title: "Say something to remember", keys: "Ctrl+Shift+Space", run: () => setSpeaking(true) });

  useEffect(() => {
    main.current?.scrollTo(0, 0);
    // A page that opens by itself must not look like someone pressed Tab.
    if (document.activeElement instanceof HTMLAnchorElement && document.activeElement.hash === "#main") document.activeElement.blur();
  }, [pathname]);

  if (fresh) return null;
  return (
    <>
      <LiveRefresh />
      <Notices />
      <a href="#main" className="sr-only z-50 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:rounded-full focus:bg-solid focus:px-5 focus:py-3">
        Skip to content
      </a>
      <Nav />
      <ActionCorner onSearch={() => setSearching(true)} onVoice={() => setSpeaking(true)} />

      <main id="main" ref={main} tabIndex={-1} className="h-dvh overflow-x-hidden overflow-y-auto outline-none">
        {children}
      </main>

      {box && (
        <Suspense>
          <ActivityCorner />
          <HeartCorner />
          <Composer open={asking} onOpen={openBox} onClose={closeBox} />
        </Suspense>
      )}
      <PhoneNav asking={box && asking} onAsk={() => (box ? setAsking((open) => !open) : router.push("/chat"))} />
      {speaking && <VoiceBar onClose={closeVoice} />}
      {searching && <Palette canAsk={box} onClose={closeSearch} />}
    </>
  );
}
