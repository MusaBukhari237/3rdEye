"use client";

import type { Activity, Heartbeat, Today } from "@thirdeye/contract";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import useSWR from "swr";
import { KEYS, useNow, useSettings } from "@/lib/hooks";
import { resolveTheme, setPrefs, usePrefs } from "@/lib/prefs";
import { formatTime, formatWhen } from "@/lib/time";
import { Change } from "./agent/changes";
import { Dock } from "./agent/Dock";
import {
  BookIcon,
  BrainIcon,
  ChatIcon,
  InboxIcon,
  MoonIcon,
  PulseIcon,
  SearchIcon,
  SettingsIcon,
  SparkIcon,
  SunIcon,
  TodoIcon,
} from "./icons";
import { Menu } from "./Menu";
import { Palette } from "./Palette";
import { ReminderWatcher } from "./ReminderWatcher";

const NAV = [
  { href: "/", label: "Today", Icon: SunIcon },
  { href: "/todos", label: "To-dos", Icon: TodoIcon },
  { href: "/memory", label: "Memory", Icon: BrainIcon },
  { href: "/library", label: "Library", Icon: BookIcon },
  { href: "/chat", label: "Chat", Icon: ChatIcon },
] as const;

const isActive = (pathname: string, href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

/** The pill: a well with a raised marker that slides to the page you pick. */
function Nav({ pathname }: { pathname: string }) {
  const list = useRef<HTMLDivElement>(null);
  const [marker, setMarker] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      const current = element.querySelector<HTMLElement>("[aria-current=page]");
      setMarker(current ? { left: current.offsetLeft, width: current.offsetWidth } : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [pathname]);

  return (
    <nav aria-label="Main" className="float fixed top-4 left-1/2 z-30 hidden -translate-x-1/2 rounded-full p-1.5 md:block">
      <div ref={list} className="relative flex rounded-full p-1" style={{ boxShadow: "var(--well)" }}>
        {marker && (
          <span
            aria-hidden="true"
            className="absolute inset-y-1 rounded-full bg-ink shadow-lg transition-[left,width] duration-500 ease-[var(--ease)]"
            style={marker}
          />
        )}
        {NAV.map(({ href, label, Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActive(pathname, href) ? "page" : undefined}
            className="relative flex h-13 w-19 flex-col items-center justify-center gap-0.5 rounded-full text-xs font-medium text-muted transition-colors duration-300 hover:text-fg aria-[current=page]:text-ink-fg lg:w-22"
          >
            <Icon width={21} height={21} />
            {label}
          </Link>
        ))}
      </div>
    </nav>
  );
}

function PhoneNav({ pathname, asking, onAsk }: { pathname: string; asking: boolean; onAsk: () => void }) {
  const item = ({ href, label, Icon }: (typeof NAV)[number]) => (
    <Link
      key={href}
      href={href}
      aria-current={isActive(pathname, href) ? "page" : undefined}
      className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[0.6875rem] font-medium text-muted aria-[current=page]:bg-ink aria-[current=page]:text-ink-fg"
    >
      <Icon width={21} height={21} />
      {label}
    </Link>
  );
  return (
    <nav
      aria-label="Main"
      className="float fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 flex h-17 gap-1 rounded-full p-1.5 md:hidden"
    >
      {NAV.slice(0, 2).map(item)}
      <button
        type="button"
        // Keeps the composer focused so this press can close it instead of reopening it.
        onPointerDown={(event) => asking && event.preventDefault()}
        onClick={onAsk}
        aria-label={asking ? "Close the composer" : "Ask or add"}
        aria-expanded={asking}
        className="grid aspect-square h-full shrink-0 place-items-center rounded-full bg-linear-to-br from-[#2f6bff] to-[#15c9ec] text-white shadow-lg transition-transform active:scale-90"
      >
        <SparkIcon width={25} height={25} fill="currentColor" className={`transition-transform duration-300 ${asking ? "rotate-45" : ""}`} />
      </button>
      {NAV.slice(2, 4).map(item)}
    </nav>
  );
}

function ActivityMenu() {
  const { data } = useSWR<Activity[]>(KEYS.activity, { refreshInterval: 60_000 });
  const { timezone } = useSettings();
  const now = useNow();
  const router = useRouter();

  const visit = (item: Activity) =>
    router.push(item.kind === "todo" ? `/todos?id=${encodeURIComponent(item.ref)}` : `/memory?note=${encodeURIComponent(item.ref)}`);
  const canOpen = (item: Activity) => !!item.ref && (item.kind === "todo" || item.kind === "memory") && item.action !== "delete";

  return (
    <div className="fixed bottom-5 left-5 z-30 hidden xl:block">
      <Menu
        label="What the agents did"
        side="top"
        align="start"
        width="w-96"
        triggerClass="float flex h-13 max-w-72 items-center gap-2.5 rounded-full pr-5 pl-2 text-left text-sm"
        trigger={
          <>
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-lime text-black">
              <SparkIcon width={17} height={17} />
            </span>
            <span className="min-w-0 truncate">{data?.[0]?.title ?? "Nothing changed yet"}</span>
          </>
        }
      >
        {(close) => (
          <div className="p-2">
            <p className="px-1 pb-2 font-medium">What the agents did</p>
            {!data?.length && <p className="px-1 pb-2 text-sm text-muted">Changes made by agents show up here, with undo.</p>}
            <ul className="space-y-1.5">
              {data?.slice(0, 12).map((item) => (
                <Change
                  key={item.id}
                  activity={item}
                  meta={`${item.actor === "external" ? "outside the app" : item.actor}, ${formatWhen(item.at, timezone, now)}`}
                  onOpen={
                    canOpen(item)
                      ? () => {
                          close();
                          visit(item);
                        }
                      : undefined
                  }
                />
              ))}
            </ul>
          </div>
        )}
      </Menu>
    </div>
  );
}

function HeartbeatCorner() {
  const { data } = useSWR<Heartbeat>(KEYS.heartbeat, { refreshInterval: 60_000 });
  const { timezone } = useSettings();
  if (!data) return null;
  const running = data.runs[0]?.status === "running";
  return (
    <Link
      href="/settings#heartbeat"
      className="float fixed right-5 bottom-5 z-30 hidden h-13 items-center gap-2.5 rounded-full pr-5 pl-2 text-sm xl:flex"
    >
      <span className="relative grid size-9 place-items-center rounded-full bg-accent-soft text-accent">
        <span aria-hidden="true" className="absolute inset-0 animate-[beat_2.8s_ease-out_infinite] rounded-full bg-accent/40" />
        <PulseIcon width={18} height={18} className="relative" />
      </span>
      {running ? "Checking now" : data.next_run ? `Next check ${formatTime(new Date(data.next_run), timezone)}` : "Checks are off"}
    </Link>
  );
}

function Corner({ pathname, onSearch }: { pathname: string; onSearch: () => void }) {
  const prefs = usePrefs();
  const { data } = useSWR<Today>(KEYS.today);
  const waiting = data?.new_captures ?? 0;
  return (
    <div className="float fixed top-[max(0.75rem,env(safe-area-inset-top))] right-3 z-30 flex rounded-full p-1 md:top-5.5 md:right-5">
      <button type="button" className="icon-btn" aria-label="Search" title="Search (Ctrl K)" onClick={onSearch}>
        <SearchIcon width={20} height={20} />
      </button>
      <Link
        href="/capture"
        className="icon-btn relative"
        aria-current={pathname === "/capture" ? "page" : undefined}
        aria-label={waiting ? `Capture inbox, ${waiting} new` : "Capture inbox"}
        title="Capture inbox"
      >
        <InboxIcon width={20} height={20} />
        {waiting > 0 && (
          <span className="absolute top-0.5 right-0.5 grid size-4.5 place-items-center rounded-full bg-[#d3163f] text-[0.6875rem] font-semibold text-white">
            {waiting}
          </span>
        )}
      </Link>
      <Link href="/chat" className="icon-btn md:hidden" aria-label="Chat">
        <ChatIcon width={20} height={20} />
      </Link>
      <button
        type="button"
        className="icon-btn max-md:hidden"
        aria-label="Switch between dark and light"
        title="Dark or light"
        onClick={() => setPrefs({ theme: resolveTheme(prefs.theme) === "dark" ? "light" : "dark" })}
      >
        <SunIcon width={20} height={20} className="hidden dark:block" />
        <MoonIcon width={20} height={20} className="dark:hidden" />
      </button>
      <Link
        href="/settings"
        className="icon-btn"
        aria-current={pathname === "/settings" ? "page" : undefined}
        aria-label="Settings"
        title="Settings"
      >
        <SettingsIcon width={20} height={20} />
      </Link>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const main = useRef<HTMLElement>(null);
  const [asking, setAsking] = useState(false);
  const [searching, setSearching] = useState(false);
  const openDock = useCallback(() => setAsking(true), []);
  const closeDock = useCallback(() => setAsking(false), []);
  const closeSearch = useCallback(() => setSearching(false), []);
  // Chat has its own message box; Settings has nothing to ask about.
  const dock = !pathname.startsWith("/chat") && !pathname.startsWith("/settings");

  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [pathname]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      setSearching((open) => !open);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  return (
    <>
      <ReminderWatcher />
      <a href="#main" className="sr-only z-50 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:rounded-full focus:bg-solid focus:px-5 focus:py-3">
        Skip to content
      </a>
      <Nav pathname={pathname} />
      <Corner pathname={pathname} onSearch={() => setSearching(true)} />

      <main id="main" ref={main} tabIndex={-1} className="h-dvh overflow-x-hidden overflow-y-auto outline-none">
        {children}
      </main>

      {dock && (
        <Suspense>
          <ActivityMenu />
          <HeartbeatCorner />
          <Dock open={asking} onOpen={openDock} onClose={closeDock} />
        </Suspense>
      )}
      <PhoneNav pathname={pathname} asking={dock && asking} onAsk={() => setAsking((open) => !open)} />
      {searching && <Palette canAsk={dock} onClose={closeSearch} />}
    </>
  );
}
