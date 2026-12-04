import webpush from "web-push";
import type { VapidConfig } from "../config.js";
import { errorMessage } from "../errors.js";
import type { Logger } from "../log.js";
import type { PushSubscriptionRow } from "../repo/push.js";

/** ok = accepted; gone = the subscription no longer exists; failed = worth trying again. */
export type PushResult = "ok" | "gone" | "failed";

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  todo_id: string;
}

export interface PushSender {
  send(subscription: PushSubscriptionRow, payload: PushPayload): Promise<PushResult>;
}

export function createPushSender(vapid: VapidConfig, logger: Logger): PushSender {
  return {
    async send(subscription, payload) {
      try {
        await webpush.sendNotification(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          JSON.stringify(payload),
          { vapidDetails: vapid, TTL: 24 * 60 * 60, urgency: "high", timeout: 10_000 },
        );
        return "ok";
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) return "gone";
        // The endpoint URL is a capability: log the host only.
        const host = URL.canParse(subscription.endpoint) ? new URL(subscription.endpoint).host : "unknown host";
        logger.warn(`Push to ${host} failed (${status ?? errorMessage(error)})`);
        return "failed";
      }
    },
  };
}
