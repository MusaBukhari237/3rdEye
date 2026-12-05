"use client";

import type { Activity } from "@thirdeye/contract";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import useSWR from "swr";
import { useHeartbeat } from "@/lib/heartbeat";
import { KEYS, useNow, useSettings } from "@/lib/hooks";
import { resolveTheme, setPrefs, usePrefs } from "@/lib/prefs";
import { useCommand } from "@/lib/shortcuts";
import { formatTime, formatWhen } from "@/lib/time";
import { Change } from "../agent/changes";
import { HeartIcon, MicIcon, MoonIcon, PlayIcon, SearchIcon, SettingsIcon, SparkIcon, SunIcon } from "../icons";
import { Menu } from "../Menu";

const WHO: Record<string, string> = { me: "you", external: "outside the app", mcp: "another AI app", import: "set-up" };
const who = (actor: string) => WHO[actor] ?? actor.replace(/^tool:/, "").replaceAll("-", " ");

/** Bottom left: what agents changed, with undo. */
export function ActivityCorner() {
  const { data } = useSWR<Activity[]>(KEYS.activity);
  const { timezone } = useSettings();
  const now = useNow();
  const router = useRouter();

  const visit = (item: Activity) =>
    router.push(item.kind === "todo" ? `/todos?id=${encodeURIComponent(item.ref)}` : `/memory?note=${encodeURIComponent(item.ref)}`);
  const canOpen = (item: Activity) => !!item.ref && (item.kind === "todo" || item.kind === "memory") && item.action !== "delete" && !item.undone_at;

  return (
    <div className="fixed bottom-5 left-5 z-30 hidden xl:block">
      <Menu
        label="What changed"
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
            <p className="px-1 pb-2 font-medium">What changed</p>
            {!data?.length && <p className="px-1 pb-2 text-sm text-muted">Everything your AI changes shows up here, with undo.</p>}
            <ul className="space-y-1.5">
              {data?.slice(0, 20).map((item) => (
                <Change
                  key={item.id}
                  activity={item}
                  meta={`${who(item.actor)}, ${formatWhen(item.at, timezone, now)}`}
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

/** Bottom right: a quiet heart that beats red while 3rdEye looks around. Press the heart to start one now. */
export function HeartCorner() {
  const { data, running, busy, start } = useHeartbeat();
  const { timezone } = useSettings();
  const now = useNow();
  const pathname = usePathname();
  useCommand({ id: "heartbeat.run", title: "Start a heartbeat", keys: "Ctrl+Shift+H", run: () => void (running || start()) });
  if (!data) return null;
  const next = data.next_run ? new Date(data.next_run) : null;
  const soon = next && next.getTime() - now.getTime() < 20 * 3_600_000;
  return (
    <div className="heart-pill float fixed right-5 bottom-5 z-30 hidden h-13 items-center gap-2 rounded-full pl-2 text-sm xl:flex">
      <button
        type="button"
        className="heart"
        data-beating={running ? "" : undefined}
        disabled={!!running || busy}
        aria-label={running ? "Looking around now" : "Start a heartbeat now"}
        title={running ? undefined : "Start now"}
        onClick={() => void start()}
      >
        <HeartIcon width={18} height={18} className="heart-shape" />
        <PlayIcon width={16} height={16} className="heart-go" />
      </button>
      <Link href="/heartbeat" aria-current={pathname === "/heartbeat" ? "page" : undefined} className="flex h-full items-center rounded-r-full pr-5">
        {running ? (
          <span className="text-fg">Looking around…</span>
        ) : next ? (
          `Next look ${soon ? formatTime(next, timezone) : formatWhen(data.next_run!, timezone, now)}`
        ) : (
          "Heartbeat is off"
        )}
      </Link>
    </div>
  );
}

/** Top right: search, your voice, look, settings. */
export function ActionCorner({ onSearch, onVoice }: { onSearch: () => void; onVoice: () => void }) {
  const pathname = usePathname();
  const prefs = usePrefs();
  const flip = () => setPrefs({ theme: resolveTheme(prefs.theme) === "dark" ? "light" : "dark" });
  useCommand({ id: "look.flip", title: "Switch between dark and light", keys: "Ctrl+Shift+L", run: flip });
  return (
    <div className="float fixed top-[max(0.75rem,env(safe-area-inset-top))] right-3 z-30 flex rounded-full p-1 md:top-5.5 md:right-5">
      <button type="button" className="icon-btn" aria-label="Search" title="Search (Ctrl K)" onClick={onSearch}>
        <SearchIcon width={20} height={20} />
      </button>
      <button type="button" className="icon-btn" aria-label="Say something to remember" title="Say it (Ctrl Shift Space)" onClick={onVoice}>
        <MicIcon width={20} height={20} />
      </button>
      <button type="button" className="icon-btn max-md:hidden" aria-label="Switch between dark and light" title="Dark or light" onClick={flip}>
        <SunIcon width={20} height={20} className="hidden dark:block" />
        <MoonIcon width={20} height={20} className="dark:hidden" />
      </button>
      <Link href="/settings" className="icon-btn aria-[current=page]:bg-ink aria-[current=page]:text-ink-fg" aria-current={pathname === "/settings" ? "page" : undefined} aria-label="Settings" title="Settings">
        <SettingsIcon width={20} height={20} />
      </Link>
    </div>
  );
}
