"use client";

import { useEffect } from "react";
import { checkReminders, refreshSubscription } from "@/lib/notifications";

/** While the app is open: keeps the push subscription fresh and polls reminders where push is missing. */
export function ReminderWatcher() {
  useEffect(() => {
    let running = false;
    const check = async () => {
      if (running) return;
      running = true;
      try {
        await checkReminders();
      } catch {
        // offline or no permission: try again next minute
      } finally {
        running = false;
      }
    };
    refreshSubscription().catch(() => {});
    const first = setTimeout(check, 2000);
    const timer = setInterval(check, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  return null;
}
