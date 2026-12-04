import { ulid } from "ulid";
import type { Db } from "../db/index.js";

export interface PushSubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
}

export function saveSubscription(db: Db, input: { endpoint: string; p256dh: string; auth: string }): void {
  db.prepare(
    `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
  ).run(ulid(), input.endpoint, input.p256dh, input.auth, new Date().toISOString());
}

export function listSubscriptions(db: Db): PushSubscriptionRow[] {
  return db.prepare("SELECT * FROM push_subscriptions ORDER BY created_at").all() as PushSubscriptionRow[];
}

export function deleteSubscription(db: Db, endpoint: string): void {
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
}
