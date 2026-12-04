// Notifications: Web Push where it exists, otherwise alerts while the app is open
// (including desktop wrappers that expose Tauri's global API).
import type { Todo } from "@thirdeye/contract";
import { api, errorMessage } from "./api";

interface TauriNotification {
  isPermissionGranted?: () => Promise<boolean>;
  requestPermission?: () => Promise<string>;
  sendNotification?: (options: { title: string; body?: string }) => unknown;
}

function tauri(): TauriNotification | null {
  const global = (window as unknown as { __TAURI__?: { notification?: TauriNotification } }).__TAURI__;
  return global ? (global.notification ?? {}) : null;
}

export const pushSupported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export type NotificationState = "push" | "open-only" | "off" | "blocked" | "unsupported";

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

export async function notificationState(): Promise<NotificationState> {
  try {
    const wrapper = tauri();
    if (wrapper) return (await wrapper.isPermissionGranted?.()) === false ? "off" : "open-only";
    if (!("Notification" in window)) return "unsupported";
    if (Notification.permission === "denied") return "blocked";
    if (Notification.permission !== "granted") return "off";
    return (await currentSubscription()) ? "push" : "open-only";
  } catch {
    return "off";
  }
}

function toBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

async function vapidKey(): Promise<string> {
  const fromEnv = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (fromEnv) return fromEnv;
  const { key } = await api<{ key: string }>("/push/vapid-public-key");
  return key;
}

const sameBytes = (a: ArrayBuffer | null, b: Uint8Array) =>
  !!a && a.byteLength === b.length && new Uint8Array(a).every((value, i) => value === b[i]);

async function subscribe(): Promise<void> {
  const key = await vapidKey();
  if (!key) throw new Error("Push is not set up on the server.");
  const applicationServerKey = toBytes(key);
  await navigator.serviceWorker.register("/sw.js");
  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameBytes(subscription.options.applicationServerKey, applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  try {
    await api("/push/subscribe", { method: "POST", body: subscription.toJSON() });
  } catch (error) {
    // Don't keep a subscription the server never heard about.
    await subscription.unsubscribe().catch(() => {});
    throw error;
  }
}

/** Must run from a tap or click, because browsers only ask for permission then. */
export async function enableNotifications(): Promise<{ state: NotificationState; message?: string }> {
  const wrapper = tauri();
  if (wrapper) {
    try {
      if (!(await wrapper.isPermissionGranted?.())) {
        if ((await wrapper.requestPermission?.()) === "denied") return { state: "blocked" };
      }
      return { state: "open-only" };
    } catch (error) {
      return { state: "off", message: errorMessage(error) };
    }
  }
  if (!("Notification" in window)) return { state: "unsupported" };
  const permission = await Notification.requestPermission();
  if (permission === "denied") return { state: "blocked" };
  if (permission !== "granted") return { state: "off" };
  if (!pushSupported()) return { state: "open-only" };
  try {
    await subscribe();
    return { state: "push" };
  } catch (error) {
    return { state: "open-only", message: errorMessage(error) };
  }
}

/** Sends an existing subscription again, in case the server lost it or the browser rotated it. */
export async function refreshSubscription(): Promise<void> {
  if (tauri() || !pushSupported() || Notification.permission !== "granted") return;
  if (await currentSubscription()) await subscribe();
}

const SEEN_KEY = "thirdeye.reminders.seen";
/** The server may mark a reminder as sent before this page polls, so recent ones are checked too. */
const CATCH_UP_MS = 10 * 60_000;
const memorySeen = new Set<string>();

function loadSeen(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

function remember(key: string): void {
  memorySeen.add(key);
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...loadSeen(), key].slice(-200)));
  } catch {
    // private window: the in-memory set still prevents repeats
  }
}

export function recentlyDue(todos: Todo[], now: number): Todo[] {
  return todos.filter((t) => {
    if (t.status !== "open" || !t.remind_at) return false;
    const at = new Date(t.remind_at).getTime();
    return at <= now && now - at <= CATCH_UP_MS;
  });
}

async function show(todo: Todo): Promise<void> {
  const body = todo.project || "Reminder";
  const wrapper = tauri();
  if (wrapper) {
    await wrapper.sendNotification?.({ title: todo.title, body });
    return;
  }
  const options: NotificationOptions = { body, tag: todo.id, icon: "/icon-192.png" };
  try {
    const notification = new Notification(todo.title, options);
    notification.onclick = () => {
      window.focus();
      window.location.assign(`/todos?id=${encodeURIComponent(todo.id)}`);
      notification.close();
    };
  } catch {
    // Android browsers only allow notifications through a service worker.
    const registration = await navigator.serviceWorker?.getRegistration("/");
    await registration?.showNotification(todo.title, {
      ...options,
      data: { url: `/todos?id=${encodeURIComponent(todo.id)}` },
    });
  }
}

/** One polling round of the fallback. Does nothing when Web Push is handling reminders. */
export async function checkReminders(): Promise<void> {
  const state = await notificationState();
  if (state !== "open-only") return;
  const [due, open] = await Promise.all([api<Todo[]>("/reminders/due"), api<Todo[]>("/todos?status=open")]);
  const seen = new Set([...loadSeen(), ...memorySeen]);
  for (const todo of [...due, ...recentlyDue(open, Date.now())]) {
    const key = `${todo.id}:${todo.remind_at}`;
    if (seen.has(key)) continue;
    seen.add(key);
    remember(key);
    await show(todo);
  }
}
