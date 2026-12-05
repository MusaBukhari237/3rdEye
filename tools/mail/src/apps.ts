import { appObject, appPayload, appWays, chooseWay, useWay, type ConnectedWay, type ToolContext } from "@thirdeye/tool-sdk";
import { escapeHtml, safeBody, trimReply } from "./imap.ts";
import type { FullMail, Person } from "./types.ts";

const providers = [
  { id: "gmail", name: "Gmail", logo: "gmail", aliases: ["googlemail"], multiple: true },
  { id: "outlook", name: "Outlook", logo: "outlook", aliases: ["microsoftoutlook"], multiple: true },
];

type DirectActions = { list: string; read: string; mark: string; unread?: string };
export type LinkedMail = { way: ConnectedWay; actions?: DirectActions };
const readNames = /^(?:get|read|fetch)_(?:mail|email|message)$/i;
const listNames = /^(?:list|search|fetch)_(?:mail|emails|messages)$/i;
const markNames = /^(?:mark_(?:message|email)_as_read|(?:set|update)_(?:message|email)_read(?:_status)?)$/i;
const unreadNames = /^mark_(?:message|email)_as_unread$/i;
const text = (value: unknown, max = 240) => typeof value === "string" ? value.trim().slice(0, max) : "";
const plain = (value: unknown, max = 240) => text(value, max).replace(/[\x00-\x1f\x7f]/g, " ");
const records = (value: unknown) => Array.isArray(value) ? value.map(appObject) : [];

export async function mailWays(ctx: ToolContext, used: string[] = []) {
  const known = await appWays(ctx, providers, used);
  const direct = (await ctx.apps.list()).filter((link) => link.type !== "composio" && link.status === "ready");
  if (!direct.length) return known.map((way) => ({ way }));
  const details = await ctx.apps.find("list messages read email mark as read").catch(() => []);
  const result: LinkedMail[] = [];
  for (const row of direct) {
    const actions = details.filter((action) => action.app === row.id).map((action) => action.action);
    const list = actions.find((name) => listNames.test(name));
    const read = actions.find((name) => readNames.test(name));
    const mark = actions.find((name) => markNames.test(name));
    const matched = known.find((way) => way.app === row.id);
    if (!list || !read || !mark) continue;
    const id = matched?.id ?? row.id + "/mail";
    if (used.includes(id)) continue;
    result.push({ way: matched ?? { id, app: row.id, name: row.name, through: row.name, logo: row.logo || "mail",
      account: row.account, ready: true, service: "mail", toolkit: false },
      actions: { list, read, mark, unread: actions.find((name) => unreadNames.test(name)) } });
  }
  return [...known.filter((way) => !result.some((item) => item.way.id === way.id)).map((way) => ({ way })), ...result];
}

export async function chooseMailbox(ctx: ToolContext, id: string) {
  const known = (await mailWays(ctx)).find((item) => item.way.id === id);
  if (known?.way.ready) return known;
  const way = await chooseWay(ctx, providers, id);
  return "sign_in" in way ? way : { way };
}

async function act(ctx: ToolContext, linked: LinkedMail, slug: string, input: Record<string, unknown>, direct: string) {
  return useWay(ctx, linked.way, slug, input, direct, true);
}

export async function mailboxAddress(ctx: ToolContext, account: LinkedMail) {
  if (account.actions) return text(account.way.account, 180);
  const google = account.way.service === "gmail";
  const result = appObject(await act(ctx, account, google ? "GMAIL_GET_PROFILE" : "OUTLOOK_GET_PROFILE", google ? { user_id: "me" } : {}, "get_profile"));
  return text(result.emailAddress || result.email_address || result.mail || result.email || result.userPrincipalName || result.user_principal_name, 180)
    || text(account.way.account, 180);
}

function person(value: unknown): Person {
  const row = appObject(value), addr = appObject(row.emailAddress);
  const input = text(value, 320);
  const match = /^(.*?)<([^<>]+)>$/.exec(input);
  const address = plain(row.email || row.address || addr.address || match?.[2] || (input.includes("@") ? input : ""), 180);
  return { name: plain(row.name || row.displayName || addr.name || match?.[1]?.replace(/^[" ]+|[" ]+$/g, "") || (address ? "" : input), 120),
    address, domain: address.split("@").at(-1) ?? "" };
}

function headersOf(value: unknown) {
  return new Map(records(value).map((row) => [text(row.name, 80).toLowerCase(), text(row.value, 1200)]));
}

function contentOf(row: Record<string, unknown>, mime: string, depth = 0): string {
  if (depth > 16) return "";
  if (row.mimeType === mime && typeof appObject(row.body).data === "string") {
    return Buffer.from(text(appObject(row.body).data, 180_000), "base64url").toString("utf8");
  }
  for (const part of records(row.parts)) {
    const content = contentOf(part, mime, depth + 1);
    if (content) return content;
  }
  return "";
}

export function normalizeMail(account: string, raw: unknown) {
  const row = appObject(raw);
  const id = text(row.id || row.messageId || row.message_id, 1200);
  if (!id) return null;
  const message = appObject(row.payload), headers = headersOf(message.headers ?? row.headers);
  const body = appObject(row.body);
  const html = text(row.html || (text(body.contentType).toLowerCase() === "html" ? body.content : "") ||
    contentOf(message, "text/html"), 80_000);
  const safe = safeBody(html);
  const original = text(row.text || row.messageText || row.plainText || contentOf(message, "text/plain") || safe.text ||
    body.content || row.bodyPreview || row.preview || row.snippet, 24_000);
  const preview = plain(trimReply(original), 280);
  const subject = plain(row.subject || headers.get("subject"), 240);
  const from = person(row.from || row.sender || headers.get("from"));
  const date = row.internalDate ?? row.receivedDateTime ?? row.messageTimestamp ?? row.timestamp ?? row.date ?? headers.get("date");
  const parsed = typeof date === "number" || (typeof date === "string" && /^\d{11,15}$/.test(date))
    ? Number(date) : Date.parse(text(date, 150));
  const received = new Date(parsed);
  const labels = Array.isArray(row.labelIds) ? row.labelIds : Array.isArray(row.label_ids) ? row.label_ids : [];
  const unread = typeof row.isRead === "boolean" ? !row.isRead : typeof row.unread === "boolean" ? row.unread : labels.includes("UNREAD");
  const bodyLine = subject + " " + preview;
  const code = /\b(code|passcode|verification|otp)\b/i.test(bodyLine) ? bodyLine.match(/\b\d{4,8}\b/)?.[0] ?? "" : "";
  const parts = (part: Record<string, unknown>, depth = 0): Record<string, unknown>[] =>
    depth > 10 ? [] : [part, ...records(part.parts).flatMap((item) => parts(item, depth + 1))];
  const attachments = [...records(row.attachments), ...parts(message).filter((part) => !!part.filename)].slice(0, 24)
    .map((part) => ({ name: plain(part.name || part.filename, 200), size: Number(part.size || appObject(part.body).size) || 0, type: plain(part.contentType || part.mimeType, 100) }));
  const mail: FullMail = { id: account + ":app:" + Buffer.from(id).toString("base64url"), account_id: account,
    from, subject, preview, at: Number.isFinite(+received) ? received.toISOString() : new Date(0).toISOString(), unread,
    line: subject || preview, needs: "", day: "", code, todo_id: "", files: Math.max(attachments.length, row.hasAttachments === true ? 1 : 0),
    to: (Array.isArray(row.toRecipients) ? row.toRecipients : Array.isArray(row.to) ? row.to : text(row.to || headers.get("to"), 1200).split(/,(?=[^<>]*@)/))
      .slice(0, 20).filter(Boolean).map(person),
    html: safe.html && safe.html.length <= 85_000 ? safe.html : "<pre>" + escapeHtml(original) + "</pre>",
    text: original, attachments, remote_pictures: false,
  };
  return { mail, noise: !code && (headers.has("list-unsubscribe") || labels.includes("CATEGORY_PROMOTIONS")) };
}

function mailRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const body = appObject(value);
  const rows = body.messages ?? body.emails ?? body.value ?? body.items;
  if (Array.isArray(rows)) return rows.flatMap((entry) => {
    const containers = appObject(entry).hitsContainers;
    return Array.isArray(containers) ? containers.flatMap((part) =>
      records(appObject(part).hits).map((hit) => hit.resource)) : [entry];
  });
  return [];
}

export async function listLinked(ctx: ToolContext, account: LinkedMail, id: string, input: { since?: string; q?: string }) {
  const limit = input.since ? 25 : 15;
  const terms = text(input.q, 120);
  const after = input.since ? Math.max(0, Math.floor(Date.parse(input.since) / 1000) - 1) : 0;
  let value: unknown;
  if (account.actions) {
    value = appPayload(await ctx.apps.use(account.way.app, account.actions.list, { limit, ...(terms ? { query: terms } : {}), ...(input.since ? { since: input.since } : {}) }));
  } else if (account.way.service === "gmail") {
    value = await act(ctx, account, "GMAIL_FETCH_EMAILS", {
      user_id: "me", query: ["in:inbox", after ? "after:" + after : "", terms ? '"' + terms.replace(/["\\]/g, " ") + '"' : ""].filter(Boolean).join(" "),
      max_results: limit, include_payload: false, verbose: true,
    }, "list_messages");
  } else if (terms) {
    value = await act(ctx, account, "OUTLOOK_SEARCH_MESSAGES", { query: terms, size: limit }, "search_messages");
  } else {
    value = await act(ctx, account, "OUTLOOK_LIST_MAIL_FOLDER_MESSAGES", {
      [account.way.toolkit ? "mail_folder_id" : "folder_id"]: "inbox", top: limit,
      ...(input.since ? { filter: "receivedDateTime ge " + input.since } : {}),
    }, "list_messages");
  }
  return mailRows(value).slice(0, limit).flatMap((row) => {
    const mail = normalizeMail(id, row);
    if (!mail || (input.since && mail.mail.at < input.since)) return [];
    return [mail];
  }).sort((a, b) => a.mail.at.localeCompare(b.mail.at));
}

export async function getLinked(ctx: ToolContext, account: LinkedMail, id: string, message: string) {
  const slug = account.way.service === "gmail" ? "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID" : "OUTLOOK_GET_MESSAGE";
  const data = account.actions
    ? appPayload(await ctx.apps.use(account.way.app, account.actions.read, { message_id: message }))
    : await act(ctx, account, slug, { message_id: message, ...(account.way.service === "gmail" ? { user_id: "me", format: "full" } : {}) }, "get_message");
  return normalizeMail(id, appObject(data).message ?? data)?.mail;
}

export async function markLinked(ctx: ToolContext, account: LinkedMail, message: string, read: boolean) {
  if (account.actions) {
    const statusChange = /(?:set|update)_/i.test(account.actions.mark);
    const action = statusChange || read ? account.actions.mark : account.actions.unread;
    if (!action) return false;
    appPayload(await ctx.apps.use(account.way.app, action, { message_id: message, ...(statusChange ? { is_read: read } : {}) }));
  } else if (account.way.service === "gmail") {
    await act(ctx, account, "GMAIL_ADD_LABEL_TO_EMAIL", { user_id: "me", message_id: message,
      add_label_ids: read ? [] : ["UNREAD"], remove_label_ids: read ? ["UNREAD"] : [] }, "set_message_read");
  } else {
    await act(ctx, account, "OUTLOOK_UPDATE_EMAIL", { message_id: message, is_read: read }, "set_message_read");
  }
  return true;
}
export async function linkedUnread(ctx: ToolContext, account: LinkedMail) {
  if (account.actions) return undefined;
  const google = account.way.service === "gmail";
  const detail = appObject(await act(ctx, account,
    google ? "GMAIL_GET_LABEL" : "OUTLOOK_GET_MAIL_FOLDER",
    google ? { user_id: "me", label_id: "INBOX" } : { [account.way.toolkit ? "mail_folder_id" : "folder_id"]: "inbox" },
    google ? "get_label" : "get_mail_folder",
  ));
  const value = detail.messagesUnread ?? detail.unreadItemCount;
  return typeof value === "number" && value >= 0 ? value : undefined;
}
