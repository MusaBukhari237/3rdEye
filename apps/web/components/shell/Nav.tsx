"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type DragEvent, type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isActive, moveNav, NAV_SLOTS, type NavItem, useNav } from "@/lib/nav";
import { useCommand } from "@/lib/shortcuts";
import { MoreIcon, StoreIcon } from "../icons";
import { NavIcon } from "../NavIcon";
import { Sheet } from "../Sheet";

const ADD = { href: "/tools", label: "Add tool" };

function Badge({ item }: { item: NavItem }) {
  if (item.problem) return <span className="nav-badge bg-amber text-black" aria-label="Needs your attention">!</span>;
  if (!item.badge) return null;
  return <span className="nav-badge bg-[#d3163f] text-white" aria-label={`${item.badge} new`}>{item.badge > 99 ? "99+" : item.badge}</span>;
}

/** Chat is 3rdEye itself, so it wears the mark. The rest are plain icons. */
function Glyph({ item, size }: { item: NavItem; size: number }) {
  if (item.id === "chat") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src="/mark.svg" alt="" draggable={false} className="nav-mark" style={{ width: size + 7, height: size + 7 }} />;
  }
  return <NavIcon name={item.icon} src={item.tool && item.icon.endsWith(".svg") ? `/api/proxy/tools/${item.tool.id}/icon` : undefined} width={size} height={size} />;
}

/** Drag a tab to a new place, also between the bar and More. Alt with an arrow key does the same. */
function useArrange(items: NavItem[], save: (order: string[]) => void) {
  const [draft, setDraft] = useState<string[] | null>(null);
  const dragged = useRef<string | null>(null);
  const order = draft ?? items.map((item) => item.id);
  const byId = new Map(items.map((item) => [item.id, item]));

  const tab = (id: string) => ({
    draggable: true,
    "data-dragging": draft && dragged.current === id ? "" : undefined,
    onDragStart: (event: DragEvent) => {
      dragged.current = id;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", id);
      // The browser takes its picture of the tab first; then it can fade.
      setTimeout(() => setDraft(items.map((item) => item.id)), 0);
    },
    onDragOver: (event: DragEvent) => {
      if (!dragged.current) return;
      event.preventDefault();
      if (dragged.current === id) return;
      const box = event.currentTarget.getBoundingClientRect();
      const after = event.clientX > box.left + box.width / 2;
      setDraft((current) => {
        const list = current ?? order;
        const target = after ? (list.filter((other) => other !== dragged.current)[list.filter((other) => other !== dragged.current).indexOf(id) + 1] ?? null) : id;
        const next = moveNav(list, dragged.current!, target);
        return next.join() === list.join() ? list : next;
      });
    },
    onDrop: (event: DragEvent) => event.preventDefault(),
    onDragEnd: () => {
      if (draft && draft.join() !== items.map((item) => item.id).join()) save(draft);
      dragged.current = null;
      setDraft(null);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      const at = order.indexOf(id);
      const to = at + (event.key === "ArrowLeft" ? -1 : 1);
      if (to < 0 || to >= order.length) return;
      const next = [...order];
      [next[at], next[to]] = [next[to]!, next[at]!];
      save(next);
    },
  });

  return { list: order.flatMap((id) => byId.get(id) ?? []), dragging: draft !== null, tab };
}

/** The pill: a well with a raised marker that slides to the page you pick. */
export function Nav() {
  const pathname = usePathname();
  const { items, save, ready } = useNav();
  const { list, dragging, tab } = useArrange(items, (order) => void save(order));
  const bar = useRef<HTMLDivElement>(null);
  const [marker, setMarker] = useState<{ left: number; width: number } | null>(null);
  const [more, setMore] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const shown = list.slice(0, NAV_SLOTS);
  const rest = list.slice(NAV_SLOTS);
  const room = list.length < NAV_SLOTS;
  const key = shown.map((item) => item.id).join();

  useLayoutEffect(() => {
    const element = bar.current;
    if (!element) return;
    const measure = () => {
      const current = element.querySelector<HTMLElement>("[aria-current=page]");
      setMarker(current ? { left: current.offsetLeft, width: current.offsetWidth } : null);
    };
    measure();
    // Page titles at the top left stop short of the nav, at any app size.
    const width = () => {
      const nav = element.closest("nav")?.offsetWidth ?? 0;
      const root = document.documentElement;
      root.style.setProperty("--nav-w", `${nav}px`);
      // Too little room beside it (a big app size): the title goes below the nav instead of being cut.
      root.toggleAttribute("data-cramped", nav > 0 && (innerWidth - nav) / 2 < 15 * parseFloat(getComputedStyle(root).fontSize));
    };
    width();
    const observer = new ResizeObserver(() => { measure(); width(); });
    observer.observe(element);
    addEventListener("resize", width);
    return () => { observer.disconnect(); removeEventListener("resize", width); };
  }, [pathname, key]);

  // Ctrl+1 to Ctrl+7 open the tabs as they are arranged now.
  const router = useRouter();
  useEffect(() => {
    const press = (event: globalThis.KeyboardEvent) => {
      const n = Number(event.key);
      if (!event.altKey || event.ctrlKey || event.metaKey || !(n >= 1 && n <= NAV_SLOTS) || !shown[n - 1]) return;
      event.preventDefault();
      router.push(shown[n - 1]!.href);
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  });

  const open = () => {
    clearTimeout(closing.current);
    setMore(true);
  };
  const close = () => {
    clearTimeout(closing.current);
    closing.current = setTimeout(() => setMore(false), 180);
  };
  const panel = !room && (more || dragging);

  return (
    <nav
      aria-label="Main"
      className="fixed top-4 left-1/2 z-30 hidden -translate-x-1/2 md:block"
      onPointerLeave={close}
      onKeyDown={(event) => event.key === "Escape" && setMore(false)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && setMore(false)}
    >
      <div className="float rounded-full p-1.5">
        <div ref={bar} className="relative flex rounded-full p-1" style={{ boxShadow: "var(--well)" }}>
          {marker && (
            <span
              aria-hidden="true"
              className="absolute inset-y-1 rounded-full bg-ink shadow-lg transition-[left,width] duration-500 ease-[var(--ease)]"
              style={marker}
            />
          )}
          {ready &&
            shown.map((item) => (
              <Link key={item.id} href={item.href} aria-current={isActive(pathname, item.href) ? "page" : undefined} data-tab={item.id} className="nav-tab" {...tab(item.id)}>
                <span className="relative grid h-[1.375rem] place-items-center">
                  <Glyph item={item} size={21} />
                  <Badge item={item} />
                </span>
                <span className="max-w-full truncate px-1">{item.label}</span>
              </Link>
            ))}
          {ready && room && (
            <Link href={ADD.href} aria-current={pathname.startsWith("/tools") ? "page" : undefined} className={`nav-tab ${pathname.startsWith("/tools") ? "" : "text-muted/80"}`}>
              <span className="grid h-[1.375rem] place-items-center">
                <StoreIcon width={20} height={20} />
              </span>
              {ADD.label}
            </Link>
          )}
        </div>
      </div>
      {ready && !room && (
        <button
          type="button"
          aria-label={`${rest.length} more ${rest.length === 1 ? "page" : "pages"}`}
          aria-expanded={panel}
          className="nav-more"
          onPointerEnter={(event) => event.pointerType === "mouse" && open()}
          onFocus={(event) => event.currentTarget.matches(":focus-visible") && open()}
          onClick={() => setMore((value) => !value)}
        >
          <span>{rest.length} more</span>
          <MoreIcon width={13} height={13} strokeWidth={2.6} className={`transition-transform duration-300 ${panel ? "rotate-180" : ""}`} />
        </button>
      )}
      {panel && (
        <div className="absolute top-full left-1/2 w-max max-w-[92vw] -translate-x-1/2 pt-4" onPointerEnter={open}>
          <div className="float animate-[pop_0.2s_var(--ease)] rounded-[1.75rem] p-2.5">
            <div className="flex max-w-[40rem] flex-wrap justify-center gap-1">
              {rest.map((item) => (
                <Link key={item.id} href={item.href} onClick={() => setMore(false)} aria-current={isActive(pathname, item.href) ? "page" : undefined} className="nav-tab nav-tab-more" {...tab(item.id)}>
                  <span className="relative grid h-[1.375rem] place-items-center">
                    <Glyph item={item} size={21} />
                    <Badge item={item} />
                  </span>
                  <span className="max-w-full truncate px-1">{item.label}</span>
                </Link>
              ))}
              <Link href={ADD.href} onClick={() => setMore(false)} className="nav-tab nav-tab-more">
                <span className="grid h-[1.375rem] place-items-center">
                  <StoreIcon width={20} height={20} />
                </span>
                {ADD.label}
              </Link>
            </div>
            <p className="px-3 pt-1 pb-0.5 text-center text-xs text-muted">Drag tabs to arrange them. The first one opens with the app.</p>
          </div>
        </div>
      )}
    </nav>
  );
}

/** Phones: two tabs, the round button for the small chat box, one tab, and everything else. */
export function PhoneNav({ asking, onAsk }: { asking: boolean; onAsk: () => void }) {
  const pathname = usePathname();
  const { items, save, ready } = useNav();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [pathname]);

  const inBar = items.slice(0, 3);
  const tab = (item: NavItem) => (
    <Link key={item.id} href={item.href} aria-current={isActive(pathname, item.href) ? "page" : undefined} className="phone-tab">
      <span className="relative">
        <Glyph item={item} size={21} />
        <Badge item={item} />
      </span>
      <span className="max-w-full truncate">{item.label}</span>
    </Link>
  );
  const swap = (at: number, by: number) => {
    const order = items.map((item) => item.id);
    [order[at], order[at + by]] = [order[at + by]!, order[at]!];
    void save(order);
  };

  return (
    <>
      <nav aria-label="Main" className="float fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 flex h-17 gap-1 rounded-full p-1.5 md:hidden">
        {ready && inBar.slice(0, 2).map(tab)}
        <button
          type="button"
          // Keeps the composer focused so this press can close it instead of reopening it.
          onPointerDown={(event) => asking && event.preventDefault()}
          onClick={onAsk}
          aria-label={asking ? "Close the chat box" : "Ask or add"}
          aria-expanded={asking}
          className="grid aspect-square h-full shrink-0 place-items-center rounded-full bg-linear-to-br from-[#0a1238] to-[#1c3bb8] text-white shadow-lg transition-transform active:scale-90"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/mark.svg" alt="" draggable={false} className={`size-9 transition-transform duration-300 ${asking ? "rotate-90" : ""}`} />
        </button>
        {ready && inBar.slice(2).map(tab)}
        <button type="button" className="phone-tab" aria-expanded={more} onClick={() => setMore(true)}>
          <span className="relative">
            <MoreIcon width={21} height={21} className="rotate-180" />
            {items.slice(3).some((item) => item.badge || item.problem) && <span className="absolute -top-0.5 -right-1 size-2.5 rounded-full bg-[#d3163f]" />}
          </span>
          More
        </button>
      </nav>
      {more && (
        <Sheet label="All pages" onClose={() => setMore(false)}>
          <ul className="space-y-1">
            {items.map((item, i) => (
              <li key={item.id} className="flex items-center rounded-2xl hover:bg-surface-2">
                <Link href={item.href} className="flex min-h-14 min-w-0 flex-1 items-center gap-4 px-3">
                  <span className="relative text-muted">
                    <Glyph item={item} size={24} />
                    <Badge item={item} />
                  </span>
                  <span className="truncate">{item.label}</span>
                </Link>
                <button type="button" className="icon-btn" aria-label={`Move ${item.label} up`} disabled={i === 0} onClick={() => swap(i, -1)} style={{ opacity: i ? 1 : 0.25 }}>
                  <MoreIcon width={18} height={18} className="rotate-180" />
                </button>
                <button type="button" className="icon-btn" aria-label={`Move ${item.label} down`} disabled={i === items.length - 1} onClick={() => swap(i, 1)} style={{ opacity: i < items.length - 1 ? 1 : 0.25 }}>
                  <MoreIcon width={18} height={18} />
                </button>
              </li>
            ))}
          </ul>
          <Link href={ADD.href} className="btn mt-3 w-full">
            <StoreIcon width={19} height={19} /> Add a tool
          </Link>
        </Sheet>
      )}
    </>
  );
}

/** The first tab opens with the app. Only on a fresh visit, so "Today" stays reachable. */
export function useFirstPage() {
  const pathname = usePathname();
  const router = useRouter();
  const { items, ready } = useNav();
  const first = items[0]?.href;
  useEffect(() => {
    if (!ready || !first) return;
    try {
      if (sessionStorage.getItem("thirdeye-opened")) return;
      sessionStorage.setItem("thirdeye-opened", "1");
    } catch {
      return; // storage is blocked: stay where we are
    }
    if (pathname === "/" && first !== "/" && !window.location.search) router.replace(first);
    // Only the first time everything is known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, first]);
  useCommand({ id: "app.home", title: "Go to the first page", keys: "Alt+Home", run: () => first && router.push(first) });
}
