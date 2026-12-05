import { get } from "node:https";
import { lookup, resolveMx, resolveSrv } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { ImapFlow, type FetchMessageObject } from "imapflow";
import PostalMime from "postal-mime";
import { parseHTML } from "linkedom";
import type { FullMail, Provider } from "./types.ts";

const providers: [string, Provider["id"], string, string, string, string][] = [
  ["gmail.com googlemail.com", "gmail", "Gmail", "imap.gmail.com", "https://myaccount.google.com/apppasswords", "Turn on 2-Step Verification, then create an app password."],
  ["icloud.com me.com mac.com", "icloud", "iCloud", "imap.mail.me.com", "https://account.apple.com/", "Open Sign-In and Security, then App-Specific Passwords, and generate a password."],
  ["yahoo.com ymail.com rocketmail.com", "yahoo", "Yahoo", "imap.mail.yahoo.com", "https://login.yahoo.com/account/security", "Open Account Security and generate an app password."],
  ["fastmail.com fastmail.fm", "fastmail", "Fastmail", "imap.fastmail.com", "https://app.fastmail.com/settings/security", "Open Privacy & Security and create a mail app password."],
  ["zoho.com zohomail.com", "zoho", "Zoho", "imap.zoho.com", "https://accounts.zoho.com/home#security/app_password", "Enable IMAP in Zoho Mail. Create an app password if you use two-factor authentication."],
  ["proton.me protonmail.com protonmail.ch pm.me", "proton", "Proton Mail", "", "https://proton.me/mail/bridge", "Proton needs Mail Bridge on the same computer. This tool uses public mail servers."],
  ["outlook.com hotmail.com live.com msn.com", "outlook", "Outlook", "outlook.office365.com", "", "Outlook requires Microsoft sign-in. Connect it in 3rdEye Settings, under Apps."],
];

const blocked = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) blocked.addSubnet(address, bits);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const validHost = (host: string) => host.length < 254 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(host);

async function publicAddress(host: string) {
  if (!validHost(host) || isIP(host)) throw new Error("Enter a public mail server name.");
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address, family }) =>
    family === 4 ? blocked.check(address) : !globalV6.check(address, "ipv6"))) {
    throw new Error("Enter a public mail server name.");
  }
  return (addresses.find(({ family }) => family === 4) ?? addresses[0]).address;
}

export async function guess(address: string): Promise<Provider> {
  const domain = address?.trim().split("@").at(-1)?.toLowerCase() ?? "";
  if (!address?.includes("@") || !validHost(domain)) throw new Error("Enter a mail address.");
  const provider = providers.find(([domains]) => domains.split(" ").includes(domain));
  if (provider) {
    const [, id, name, host, link, info] = provider;
    const unavailable = id === "outlook" || id === "proton";
    return { id, name, host, port: 993, sign_in: unavailable ? "not-possible" : "app-password",
      steps: unavailable ? [] : [info], link, note: unavailable ? info : "" };
  }
  const [config, srv, mx] = await Promise.all([
    autoconfig(domain).catch(() => null),
    resolveSrv("_imaps._tcp." + domain).catch(() => []),
    resolveMx(domain).catch(() => []),
  ]);
  const candidates = [
    ...(config ? [config] : []),
    ...srv.sort((a, b) => a.priority - b.priority).map(({ name, port }) => ({ host: name.replace(/\.$/, ""), port })),
    ...mx.sort((a, b) => a.priority - b.priority).map(({ exchange }) => ({
      host: /(?:^|\.)google\.com$/i.test(exchange) ? "imap.gmail.com" : /\.mail\.protection\.outlook\.com$/i.test(exchange) ? "outlook.office365.com" : exchange.replace(/\.$/, ""), port: 993,
    })),
    { host: "imap." + domain, port: 993 }, { host: "mail." + domain, port: 993 },
  ];
  let result = candidates.at(-2)!;
  for (const candidate of candidates.slice(0, 8)) {
    if (await publicAddress(candidate.host).catch(() => "")) { result = candidate; break; }
  }
  const recognized = providers.find(([, , , host]) => host && host === result.host);
  if (recognized) return guess("mail@" + recognized[0].split(" ")[0]);
  return { id: "other", name: domain, ...result, sign_in: "password",
    steps: ["Check the mail server name and use the password your provider gives for mail apps."], link: "", note: "" };
}

async function autoconfig(domain: string): Promise<{ host: string; port: number } | null> {
  const hostname = "autoconfig." + domain;
  const signal = AbortSignal.timeout(3500);
  const ip = await publicAddress(hostname);
  signal.throwIfAborted();
  const xml = await new Promise<string>((resolve, reject) => {
    const request = get({ hostname: ip, servername: hostname, path: "/mail/config-v1.1.xml", signal,
      headers: { host: hostname } }, (response) => {
      if (response.statusCode !== 200) { response.destroy(); resolve(""); return; }
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
        if (body.length > 24000) { response.destroy(); resolve(""); }
      });
      response.on("error", reject);
      response.on("end", () => resolve(body));
    });
    request.on("error", reject);
  });
  // The small, fixed fields suffice here. Never resolve external XML entities.
  for (const server of xml.matchAll(/<incomingServer\s+type=["']imap["'][^>]*>([\s\S]*?)<\/incomingServer>/gi)) {
    const [, body] = server;
    if (!/<socketType>\s*SSL\s*<\/socketType>/i.test(body)) continue;
    const host = body.match(/<hostname>\s*([a-z\d.-]+)\s*<\/hostname>/i)?.[1] ?? "";
    const port = Number(body.match(/<port>\s*(\d+)\s*<\/port>/i)?.[1]);
    if (validHost(host) && port >= 1 && port <= 65535) return { host, port };
  }
  return null;
}

export interface Connection { host: string; port: number; username: string }
export async function inbox<T>(connection: Connection, password: string, signal: AbortSignal, readOnly: boolean, work: (client: ImapFlow) => Promise<T>): Promise<T> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  let client: ImapFlow | undefined;
  const close = () => client?.close();
  try {
    const host = await publicAddress(connection.host);
    deadline.throwIfAborted();
    client = new ImapFlow({
      host, port: connection.port, servername: connection.host, secure: true,
      tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
      auth: { user: connection.username, pass: connection.host === "imap.gmail.com" ? password.replace(/\s/g, "") : password },
      logger: false, disableAutoIdle: true, disableCompression: true, disableBinary: true,
      connectionTimeout: 8_000, greetingTimeout: 6_000, socketTimeout: 10_000,
      maxLiteralSize: 128 * 1024, maxResponseSize: 2 * 1024 * 1024, maxResponseTokens: 16_000,
    });
    client.on("error", () => {});
    deadline.addEventListener("abort", close, { once: true });
    await client.connect();
    await client.mailboxOpen("INBOX", { readOnly });
    return await work(client);
  } catch {
    throw new Error("Could not open the inbox. Check the mail server, username and app password.");
  } finally {
    deadline.removeEventListener("abort", close);
    close();
  }
}

export const messageQuery = { uid: true, envelope: true, flags: true, internalDate: true, source: { start: 0, maxLength: 128 * 1024 } };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

export function safeBody(html: string, pictures: ReadonlyMap<string, string> = new Map()) {
  const { document } = parseHTML("<html><body><main>" + html + "</main></body></html>");
  const main = document.querySelector("main");
  if (!main) return { html: "", text: "", remote: false, urls: [] as string[] };
  const allowed = new Set("a p br div span b strong i em u s ul ol li table tbody thead tr td th h1 h2 h3 h4 pre code hr blockquote".split(" "));
  const urls = new Set<string>();
  function render(node: Node): string {
    if (node.nodeType === 3) return escapeHtml(node.textContent ?? "");
    if (node.nodeType !== 1) return "";
    const el = node as Element;
    const tag = el.localName.toLowerCase();
    if (tag === "img") {
      const src = el.getAttribute("src") ?? "";
      const tiny = ["width", "height"].some((attr) => /^\s*[012](?:px)?\s*$/i.test(el.getAttribute(attr) ?? ""));
      if (tiny) return "";
      if (/^https?:/i.test(src)) urls.add(src);
      const data = pictures.get(src);
      return data ? '<img src="' + data + '" alt="' + escapeHtml((el.getAttribute("alt") ?? "").slice(0, 120)) + '">' : "";
    }
    if (/^(script|style|svg|math|form|iframe|object|embed|template|head|noscript)$/.test(tag)) return "";
    const children = Array.from(el.childNodes, render).join("");
    if (!allowed.has(tag)) return children;
    if (tag === "a") {
      const href = el.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) return '<a href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer">' + children + '</a>';
    }
    return "<" + tag + ">" + children + (tag === "br" || tag === "hr" ? "" : "</" + tag + ">");
  }
  const clean = Array.from(main.childNodes, render).join("");
  const parsed = parseHTML("<html><body><main>" + clean + "</main></body></html>").document;
  for (const el of parsed.querySelectorAll("blockquote")) el.remove();
  for (const el of parsed.querySelectorAll("p,br,div,li,tr")) el.after(parsed.createTextNode("\n"));
  return { html: clean, text: parsed.querySelector("main")?.textContent ?? "", remote: urls.size > 0, urls: [...urls] };
}

async function picture(src: string): Promise<string> {
  const url = new URL(src);
  if (url.protocol !== "https:" || url.username || url.password || url.port || src.length > 1800) return "";
  const signal = AbortSignal.timeout(4500);
  const ip = await publicAddress(url.hostname);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const request = get({
      hostname: ip, servername: url.hostname, path: url.pathname + url.search, signal,
      headers: { host: url.hostname, accept: "image/png,image/jpeg,image/gif,image/webp" },
    }, (response) => {
      const type = response.headers["content-type"]?.split(";")[0] ?? "";
      if (response.statusCode !== 200 || !/^image\/(?:png|jpeg|gif|webp)$/.test(type)) {
        response.destroy();
        resolve("");
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("error", reject);
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > 28000) { response.destroy(); resolve(""); }
        else chunks.push(chunk);
      });
      response.on("end", () => {
        const data = Buffer.concat(chunks);
        const pixel = (type === "image/gif" && data.length >= 10 && (data.readUInt16LE(6) <= 2 || data.readUInt16LE(8) <= 2)) ||
          (type === "image/png" && data.length >= 24 && (data.readUInt32BE(16) <= 2 || data.readUInt32BE(20) <= 2));
        resolve(pixel || !data.length ? "" : "data:" + type + ";base64," + data.toString("base64"));
      });
    });
    request.on("error", reject);
  });
}

export function trimReply(text: string) {
  return text.split(/\r?\n/).slice(0, 1000).reduce<{ lines: string[]; ended: boolean }>((acc, line) => {
    if (/^\s*(On .{1,240}wrote:|[-_]+\s*Original Message\s*[-_]+)\s*$/i.test(line)) acc.ended = true;
    if (!acc.ended && !/^\s*>/.test(line)) acc.lines.push(line);
    return acc;
  }, { lines: [], ended: false }).lines.join("\n").trim();
}

const field = (text: string | undefined, max: number) => (text ?? "").replace(/[\x00-\x1f\x7f]/g, " ").slice(0, max);
const person = (value?: { name?: string; address?: string }) => ({
  name: field(value?.name, 120), address: field(value?.address, 180), domain: field(value?.address?.split("@").at(-1), 120),
});

export async function decode(account: string, validity: bigint, msg: FetchMessageObject, pictures = false): Promise<{ mail: FullMail; noise: boolean }> {
  const parsed = msg.source ? await PostalMime.parse(msg.source, { maxNestingDepth: 20, maxHeadersSize: 32768, maxPartCount: 120 }).catch(() => null) : null;
  const html = (parsed?.html ?? "").slice(0, 80_000);
  let body = safeBody(html);
  if (pictures && body.remote) {
    const images = new Map<string, string>();
    await Promise.all(body.urls.slice(0, 2).map(async (url) => {
      const data = await picture(url).catch(() => "");
      if (data) images.set(url, data);
    }));
    if (images.size) body = safeBody(html, images);
  }
  const original = (parsed?.text || body.text).slice(0, 24000);
  const excerpt = trimReply(original);
  const subject = field(msg.envelope?.subject, 240);
  const from = person(msg.envelope?.from?.[0]);
  const attachments = (parsed?.attachments ?? []).slice(0, 24).map((item) => ({
    name: field(item.filename ?? undefined, 200), size: typeof item.content === "string" ? Buffer.byteLength(item.content) : item.content.byteLength, type: field(item.mimeType, 100),
  }));
  const code = /\b(code|passcode|verification|otp)\b/i.test(subject + " " + excerpt.slice(0, 400))
    ? (subject + " " + excerpt.slice(0, 400)).match(/\b\d{4,8}\b/)?.[0] ?? "" : "";
  return {
    mail: { account_id: account, id: account + ":" + validity + ":" + msg.uid, from, subject,
      at: new Date(msg.internalDate || msg.envelope?.date || 0).toISOString(),
      unread: !msg.flags?.has("\\Seen"), files: attachments.length, preview: field(excerpt, 280),
      line: subject || field(excerpt, 140), needs: "", day: "", code, todo_id: "",
      to: (msg.envelope?.to ?? []).slice(0, 20).map(person), attachments,
      html: body.html.length <= 85000 && body.html ? body.html : "<pre>" + escapeHtml(original) + "</pre>",
      text: original, remote_pictures: body.remote },
    noise: !code && !!parsed?.headers.some(({ key, value }) => key === "list-unsubscribe" || (key === "precedence" && /bulk|list/i.test(value))),
  };
}
