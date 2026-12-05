"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { api } from "@/lib/api";
import { tempId } from "@/lib/id";
import { useLive } from "@/lib/live";
import { refreshSubscription } from "@/lib/notifications";
import { useToast } from "./Toast";

const PRESENCE_MS = 30_000;

/** Small messages while the app is open, and telling the server that it is, so phones and desktops stay quiet. */
export function Notices() {
  const toast = useToast();
  const router = useRouter();

  useLive("notice", ({ notice, places }) => {
    if (!places.app || document.hidden) return;
    const { href } = notice;
    // Already looking at it.
    if (href && window.location.pathname + window.location.search === href) return;
    if (notice.kind === "heartbeat" && window.location.pathname === "/heartbeat") return;
    toast({
      message: notice.title,
      detail: notice.body,
      ...(href ? { actionLabel: "Open", onAction: () => router.push(href) } : {}),
    });
  });

  useEffect(() => {
    const client = tempId();
    const tell = () => void api("/presence", { method: "POST", body: { open: !document.hidden, client } }).catch(() => {});
    refreshSubscription().catch(() => {});
    tell();
    const timer = setInterval(() => !document.hidden && tell(), PRESENCE_MS);
    document.addEventListener("visibilitychange", tell);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tell);
    };
  }, []);
  return null;
}
