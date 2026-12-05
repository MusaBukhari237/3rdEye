"use client";

import { NOTICES, type NoticeKind, type NoticePlaces, type NoticeSettings } from "@thirdeye/contract/live";
import { useEffect, useState } from "react";
import { useToast } from "@/components/Toast";
import { api, ApiError, errorMessage } from "@/lib/api";
import { enableNotifications, notificationState, type NotificationState } from "@/lib/notifications";
import { BellIcon, CheckIcon, HomeIcon, PhoneIcon } from "@/components/icons";
import { SettingRow, ToggleRow, type SaveSettings } from "./Controls";

const LABEL: Record<NoticeKind, string> = { reminder: "Reminders", heartbeat: "Heartbeat", capture: "Captures", chat: "Chat replies", permission: "Questions", tool: "Tools" };
const ABOUT: Record<NoticeKind, string> = { reminder: "When a to-do is due", heartbeat: "What it found on its look around", capture: "When something you sent is sorted", chat: "When an answer is ready", permission: "When an AI asks before it does something", tool: "What your tools want to tell you" };
const PLACES: [keyof NoticePlaces, string, typeof BellIcon][] = [["app", "Inside 3rdEye", BellIcon], ["push", "Phone and browser", PhoneIcon], ["desktop", "Desktop app", HomeIcon]];
const SHORT: Record<keyof NoticePlaces, string> = { app: "In app", push: "Phone", desktop: "Desktop" };
const STATE: Record<NotificationState, string> = {
  push: "Browser notifications are on, including while 3rdEye is closed.",
  "open-only": "This device can show notifications while 3rdEye is open.",
  off: "Allow notifications to get them on this device.",
  blocked: "This browser was told not to show them.",
  unsupported: "This browser can show messages inside 3rdEye.",
};

export function Notifications({ notices, save }: { notices: NoticeSettings; save: SaveSettings }) {
  const [state, setState] = useState<NotificationState>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const toast = useToast();
  useEffect(() => { void notificationState().then(setState); }, []);
  const change = (patch: Partial<NoticeSettings>) => void save({ notices: { ...notices, ...patch } });
  return <div className="notices">
    <SettingRow title="This device" detail={state ? STATE[state] : "Checking notification permission…"}>
      <div className="flex flex-wrap gap-2">
        {state === "off" && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => {
          setBusy(true);
          void enableNotifications().then((result) => { setState(result.state); setMessage(result.message || ""); })
            .catch((cause: unknown) => setMessage(errorMessage(cause))).finally(() => setBusy(false));
        }}>Allow notifications</button>}
        <button type="button" className="btn" disabled={busy} onClick={async () => {
          setBusy(true);
          setMessage("");
          try {
            await api("/notices/test", { method: "POST" });
          } catch (cause) {
            if (cause instanceof ApiError && cause.status === 404) {
              if (state === "push" || state === "open-only") {
                const registration = await navigator.serviceWorker?.getRegistration("/");
                if (registration) await registration.showNotification("3rdEye test notification").catch(() => toast({ message: "3rdEye test notification" }));
                else if (typeof Notification !== "undefined" && Notification.permission === "granted") {
                  try { new Notification("3rdEye test notification"); } catch { toast({ message: "3rdEye test notification" }); }
                } else toast({ message: "3rdEye test notification" });
              } else toast({ message: "3rdEye test notification" });
            } else setMessage(errorMessage(cause));
          } finally { setBusy(false); }
        }}>Send test</button>
      </div>
    </SettingRow>
    {message && <p className="text-sm text-danger" role="alert">{message}</p>}
    {(state === "off" || state === "blocked" || state === "unsupported") && <p className="notice-help">{/iPhone|iPad/.test(typeof navigator === "undefined" ? "" : navigator.userAgent)
      ? "On iPhone or iPad: Share, then Add to Home Screen. Open 3rdEye from there to allow notifications."
      : state === "blocked" ? "Click the icon beside the address, allow notifications, then reload." : ""}</p>}
    <h3 className="notice-head">What tells you, and where</h3>
    <ul className="notice-list">
      {NOTICES.map((kind) => <li key={kind}>
        <span><b>{LABEL[kind]}</b><small>{ABOUT[kind]}</small></span>
        <span className="notice-places">{PLACES.map(([place, label, Icon]) => {
          const on = notices.kinds[kind][place];
          return <button key={place} type="button" className="part-pill" aria-pressed={on} title={label} aria-label={`${LABEL[kind]}: ${label}`}
            onClick={() => change({ kinds: { ...notices.kinds, [kind]: { ...notices.kinds[kind], [place]: !on } } })}>
            {on ? <CheckIcon width={14} height={14} strokeWidth={2.8} /> : <Icon width={14} height={14} />}<span>{SHORT[place]}</span>
          </button>;
        })}</span>
      </li>)}
    </ul>
    <h3 className="notice-head">Quiet</h3>
    <ToggleRow title="When 3rdEye is in front" detail="No phone, browser or desktop alerts while you are looking at it." checked={notices.quiet_when_open} onChange={(value) => change({ quiet_when_open: value })} />
    <ToggleRow title="At night" detail="Reminders still come through." checked={!!notices.quiet_hours} onChange={(value) => change({ quiet_hours: value ? { from: "22:00", to: "07:00" } : null })} />
    {notices.quiet_hours && <div className="notice-hours">{(["from", "to"] as const).map((end) => <label key={end}><span className="label">{end === "from" ? "From" : "Until"}</span><input className="field" type="time" value={notices.quiet_hours![end]} onChange={(event) => { if (event.target.value) change({ quiet_hours: { ...notices.quiet_hours!, [end]: event.target.value } }); }} /></label>)}</div>}
  </div>;
}
