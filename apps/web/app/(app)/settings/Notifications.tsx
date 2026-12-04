"use client";

import { useEffect, useState } from "react";
import { BellIcon } from "@/components/icons";
import { Spinner } from "@/components/ui";
import { errorMessage } from "@/lib/api";
import { enableNotifications, type NotificationState, notificationState } from "@/lib/notifications";

const TEXT: Record<NotificationState, string> = {
  push: "On. Reminders arrive even when the app is closed.",
  "open-only": "On while the app is open.",
  off: "Off.",
  blocked: "Blocked. Allow notifications for this app in your browser settings.",
  unsupported: "This browser can’t show notifications.",
};

export function Notifications() {
  const [state, setState] = useState<NotificationState | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    void notificationState().then(setState);
    // iPhone and iPad only allow notifications for apps added to the Home Screen.
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    setIosHint(ios && !window.matchMedia("(display-mode: standalone)").matches);
  }, []);

  async function enable() {
    setBusy(true);
    setMessage("");
    try {
      const result = await enableNotifications();
      setState(result.state);
      setMessage(result.message ?? "");
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <p role="status" className="min-h-6 text-sm">
        {state ? TEXT[state] : ""}
      </p>
      {message && <p className="mt-1 text-sm break-words text-warn">{message}</p>}
      {iosHint && <p className="mt-1 text-sm text-muted">On iPhone: Share → Add to Home Screen, open it from there, then enable.</p>}
      {state !== "push" && (
        <button
          type="button"
          className="btn btn-primary mt-3 w-full sm:w-auto"
          disabled={busy || state === null || state === "blocked" || state === "unsupported"}
          onClick={enable}
        >
          {busy ? <Spinner /> : <BellIcon width={18} height={18} />}
          Enable notifications
        </button>
      )}
    </div>
  );
}
