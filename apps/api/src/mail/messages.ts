import type { MailMessage, MailMessageDetail } from "@thirdeye/contract";
import { parseHTML } from "linkedom";
import PostalMime from "postal-mime";
import { MAX_MAIL_SOURCE, type InboxMessage, timestamp } from "./imap.js";

const MAX_EXCERPT = 4_000;
const MAX_SNIPPET = 400;

function plainText(html: string): string {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  for (const element of document.querySelectorAll(
    "script,style,head,template,noscript,iframe,object,embed,svg,img,video,audio,source,blockquote,[hidden],[type=cite],.gmail_quote,.yahoo_quoted",
  )) element.remove();
  for (const element of document.querySelectorAll("br,p,div,li,table,tr,h1,h2,h3")) element.after(document.createTextNode("\n"));
  return document.body.textContent ?? "";
}

function cleanText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "");
}

function trimReply(value: string): string {
  const lines: string[] = [];
  for (const line of cleanText(value).split(/\r?\n/)) {
    if (/^\s*(?:On .{1,240}wrote:|[-_]{2,}\s*(?:Original Message|Forwarded message)?\s*[-_]{2,})\s*$/i.test(line)) break;
    if (!/^\s*>/.test(line)) lines.push(line.trim());
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_EXCERPT);
}

async function excerpt(source: Buffer | undefined): Promise<string> {
  if (!source?.length) return "";
  try {
    const parsed = await PostalMime.parse(source.subarray(0, MAX_MAIL_SOURCE), {
      maxNestingDepth: 20, maxHeadersSize: 32 * 1024, maxPartCount: 120, forceRfc822Attachments: true,
    });
    return trimReply(parsed.html ? plainText(parsed.html) : parsed.text ?? "");
  } catch {
    // Malformed MIME still has usable IMAP envelope metadata.
    return "";
  }
}

function field(value: string | undefined, limit: number): string {
  return cleanText(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
}

export async function summarizeMail(accountId: string, message: InboxMessage): Promise<MailMessageDetail> {
  const sender = message.envelope?.from?.[0];
  const text = await excerpt(message.source);
  const name = field(sender?.name, 120);
  const address = field(sender?.address, 160);
  return {
    account_id: accountId, id: message.id, from: name && address ? `${name} <${address}>` : name || address,
    subject: field(message.envelope?.subject, 300), at: new Date(timestamp(message)).toISOString(),
    unread: !message.flags?.has("\\Seen"), snippet: text.replace(/\s+/g, " ").slice(0, MAX_SNIPPET), text,
  };
}

export async function listMailSummaries(accountId: string, messages: InboxMessage[]): Promise<MailMessage[]> {
  const result: MailMessage[] = [];
  for (const message of messages) {
    const { text: _excerpt, ...summary } = await summarizeMail(accountId, message);
    result.push(summary);
  }
  return result;
}
