"use client";

// What the navigation shows and in which order. The order is a setting, so every device has the same one.
import type { InstalledTool } from "@thirdeye/contract/tools";
import { useCallback, useMemo } from "react";
import useSWR, { useSWRConfig } from "swr";
import { api, errorMessage } from "./api";
import { KEYS, useSettings } from "./hooks";
import { useToast } from "@/components/Toast";

/** Places in the bar. What doesn't fit is under More. */
export const NAV_SLOTS = 7;

export interface NavItem {
  id: string;
  href: string;
  label: string;
  /** Name for NavIcon: a built-in page's id or the tool's icon. */
  icon: string;
  tool?: InstalledTool;
  badge: number;
  /** It needs the owner: sign in again, finish setting up. */
  problem: boolean;
}

const PAGES: [id: string, href: string, label: string][] = [
  ["today", "/", "Today"],
  ["todos", "/todos", "To-dos"],
  ["memory", "/memory", "Memory"],
  ["chat", "/chat", "Chat"],
  ["capture", "/capture", "Capture"],
];

/** The saved order first, then whatever it doesn't know yet. Things that are gone are dropped. */
export function orderNav<T extends { id: string }>(items: T[], saved: string[]): T[] {
  const rank = new Map(saved.map((id, i) => [id, i]));
  return items
    .map((item, i) => ({ item, at: rank.get(item.id) ?? saved.length + i }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);
}

/** Put `id` where `before` is now (null = at the end). */
export function moveNav(order: string[], id: string, before: string | null): string[] {
  if (id === before) return order;
  const rest = order.filter((other) => other !== id);
  const at = before === null ? rest.length : rest.indexOf(before);
  return at < 0 ? order : [...rest.slice(0, at), id, ...rest.slice(at)];
}

export const isActive = (pathname: string, href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));

export function useNav() {
  const { data: settings, error } = useSettings();
  const { mutate } = useSWRConfig();
  const toast = useToast();
  const tools = useSWR<InstalledTool[]>("/tools", { shouldRetryOnError: false });
  const today = useSWR<{ new_captures: number }>(KEYS.today);
  const captures = today.data?.new_captures ?? 0;

  const items = useMemo<NavItem[]>(() => {
    const pages = PAGES.map(([id, href, label]) => ({ id, href, label, icon: id, badge: id === "capture" ? captures : 0, problem: false }));
    const added = (tools.data ?? [])
      .filter((tool) => tool.enabled && tool.manifest.page)
      .map((tool) => ({
        id: `tool:${tool.id}`,
        href: `/tool/${tool.id}`,
        label: tool.manifest.page!.label,
        icon: tool.manifest.icon,
        tool,
        badge: tool.badge,
        problem: !!tool.problem || tool.needs_setup,
      }));
    return orderNav([...pages, ...added], settings?.["nav.order"] ?? []);
  }, [tools.data, captures, settings]);

  const save = useCallback(
    async (order: string[]) => {
      await mutate(KEYS.settings, (current: object | undefined) => current && { ...current, "nav.order": order }, { revalidate: false });
      try {
        await api("/settings", { method: "PUT", body: { "nav.order": order } });
      } catch (error) {
        toast({ message: `Order not saved. ${errorMessage(error)}`, tone: "error" });
        void mutate(KEYS.settings);
      }
    },
    [mutate, toast],
  );

  // Settings that can't load still leave the usual tabs.
  return { items, save, ready: !!settings || !!error };
}
