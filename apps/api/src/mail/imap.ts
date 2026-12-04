import { lookup, resolveMx } from "node:dns/promises";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { ImapFlow, type FetchMessageObject, type ImapFlowOptions } from "imapflow";
import { HttpError, badRequest, notFound } from "../errors.js";
import { isPrivateAddress } from "../library/web.js";

export const MAX_MAIL_SOURCE = 128 * 1024;
const TIMEOUT = 22_000;
const MAX_CANDIDATES = 300;
const UINT = /^[1-9]\d{0,9}$/;

const providerHosts: Readonly<Record<string, string>> = {
  "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com",
  "outlook.com": "outlook.office365.com", "hotmail.com": "outlook.office365.com",
  "live.com": "outlook.office365.com", "msn.com": "outlook.office365.com",
  "outlook.office365.com": "outlook.office365.com", "office365.com": "outlook.office365.com", "onmicrosoft.com": "outlook.office365.com",
  "yahoo.com": "imap.mail.yahoo.com", "ymail.com": "imap.mail.yahoo.com", "rocketmail.com": "imap.mail.yahoo.com",
  "icloud.com": "imap.mail.me.com", "me.com": "imap.mail.me.com", "mac.com": "imap.mail.me.com",
};

export interface MailConnection {
  email: string;
  host: string;
  port: number;
  username: string;
}

export interface MailFilter {
  q?: string;
  since?: string;
  until?: string;
  unread?: boolean;
  limit: number;
}

export interface InboxMessage extends Pick<FetchMessageObject, "uid" | "envelope" | "internalDate" | "flags" | "source"> {
  id: string;
}

export interface ImapNetwork {
  addresses(host: string): Promise<string[]>;
  mx(domain: string): Promise<{ exchange: string; priority: number }[]>;
  createClient(options: ImapFlowOptions): ImapFlow;
}

const defaultNetwork: ImapNetwork = {
  addresses: async (host) => (await lookup(host, { all: true })).map(({ address }) => address),
  mx: resolveMx,
  createClient: (options) => new ImapFlow(options),
};

function normalizeHost(value: string): string {
  const trimmed = value.trim().toLowerCase().replace(/\.$/, "");
  if (isIP(trimmed)) return trimmed;
  // Only a host is accepted here. Keep URLs, credentials, paths and ports out of DNS and TLS options.
  if (/[\s\u0000-\u001f/\\:@?#%[\]]/.test(trimmed)) throw badRequest("Enter an IMAP hostname without a URL, path or port");
  const host = domainToASCII(trimmed);
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)) {
    throw badRequest("Enter a public IMAP hostname");
  }
  return host;
}

async function bounded<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let stop!: () => void;
  const promise = new Promise<never>((_resolve, reject) => { stop = () => reject(signal.reason); });
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

function accountDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

function oauthOnly(host: string): boolean {
  return host === "outlook.office365.com" || host === "imap-mail.outlook.com" || host === "outlook.office.com";
}

function loginProblem(host: string, error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  const code = (error as { code?: string } | null)?.code ?? "";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return badRequest("The IMAP hostname could not be resolved. Check the hostname and try again.");
  if (/CERT|TLS|SSL|SELF_SIGNED/.test(code)) return badRequest("The IMAP server's TLS certificate could not be verified. Check the hostname and port.");
  if (["CONNECT_TIMEOUT", "GREETING_TIMEOUT", "ETIMEDOUT", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH"].includes(code)
    || (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name))) {
    return badRequest("Could not reach the IMAP server over TLS. Check its hostname and port.");
  }
  if (["LiteralTooLarge", "LineTooLarge", "ResponseTooLarge", "TooManyTokens"].includes(code)) {
    return badRequest("The IMAP server returned a response larger than the allowed limit.");
  }
  if ((error as { authenticationFailed?: boolean } | null)?.authenticationFailed || code === "AUTHENTICATIONFAILED") {
    if (host === "imap.gmail.com") return badRequest("Gmail rejected the login. Use a Google app password from an account with 2-Step Verification enabled.");
    if (host === "imap.mail.yahoo.com") return badRequest("Yahoo rejected the login. Generate a Yahoo app password and try again.");
    if (host === "imap.mail.me.com") return badRequest("iCloud rejected the login. Generate an Apple app-specific password and check the username.");
    return badRequest("The IMAP login was rejected. Check the username, app password and whether IMAP is enabled.");
  }
  // Server response text is untrusted and can echo credentials or message content.
  return badRequest("Could not open the IMAP inbox in read-only mode. Verify the server settings and IMAP access.");
}

export class MailImap {
  constructor(private readonly network: ImapNetwork = defaultNetwork) {}

  private async publicAddresses(host: string, signal: AbortSignal): Promise<string[]> {
    const addresses = isIP(host) ? [host] : await bounded(this.network.addresses(host), signal);
    if (!addresses.length || addresses.some(isPrivateAddress)) throw badRequest("The IMAP host must resolve only to public addresses");
    return addresses;
  }

  async settings(email: string, overrides: { host?: string; port?: number; username?: string }, signal?: AbortSignal): Promise<MailConnection> {
    const deadline = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])]);
    const domain = accountDomain(email);
    let host = overrides.host ? normalizeHost(overrides.host) : Object.hasOwn(providerHosts, domain) ? providerHosts[domain] : undefined;
    if (!host && /\.onmicrosoft\.com$/.test(domain)) host = "outlook.office365.com";
    if (!host) {
      host = normalizeHost(`mail.${domain}`);
      try {
        await this.publicAddresses(host, deadline);
      } catch (error) {
        if (error instanceof HttpError) throw error;
        const records = await bounded(this.network.mx(domain), deadline).catch(() => []);
        const best = records.sort((a, b) => a.priority - b.priority).find(({ exchange }) => exchange && exchange !== ".");
        if (!best) throw badRequest("Could not find an IMAP host. Enter the server hostname from your email provider.");
        host = normalizeHost(best.exchange);
        if (/\.mail\.protection\.outlook\.com$/.test(host)) host = "outlook.office365.com";
        if (host === "smtp.google.com" || /\.l\.google\.com$/.test(host)) host = "imap.gmail.com";
      }
    }
    return { email, host, port: overrides.port ?? 993, username: overrides.username ?? (host === "imap.mail.me.com" ? email.split("@")[0]! : email) };
  }

  test(account: MailConnection, password: string, signal?: AbortSignal): Promise<void> {
    return this.inbox(account, password, () => Promise.resolve(), signal);
  }

  list(account: MailConnection, password: string, filter: MailFilter, signal?: AbortSignal): Promise<InboxMessage[]> {
    return this.inbox(account, password, async (client) => {
      const mailbox = client.mailbox;
      if (!mailbox || !mailbox.exists) return [];
      const cutoff = filter.since ? Date.parse(filter.since) : -Infinity;
      const upper = filter.until ? Date.parse(filter.until) : Infinity;
      const options = { uid: true } as const;
      let range: string | number[] = `${Math.max(1, mailbox.exists - filter.limit + 1)}:*`;
      let byUid = false;
      if (filter.since || filter.unread || filter.q) {
        // IMAP date searches have day precision. Filter the resulting UTC timestamps again below.
        const found = await client.search({
          ...(filter.since ? { since: new Date(cutoff - 86_400_000) } : {}),
          ...(filter.unread ? { seen: false } : {}),
          ...(filter.q ? { or: [{ subject: filter.q }, { from: filter.q }, { body: filter.q }] } : {}),
        }, options);
        if (!found || !found.length) return [];
        range = found.sort((a, b) => a - b).slice(-Math.min(MAX_CANDIDATES, filter.limit * 3));
        byUid = true;
      }
      const times = new Map<number, number>();
      for await (const msg of client.fetch(range, { uid: true, internalDate: true }, { uid: byUid })) {
        const at = timestamp(msg);
        if (at >= cutoff && at <= upper) times.set(msg.uid, at);
      }
      const uids = [...times.keys()].sort((a, b) => times.get(b)! - times.get(a)! || b - a).slice(0, filter.limit);
      if (!uids.length) return [];
      const messages: InboxMessage[] = [];
      for await (const msg of client.fetch(uids, messageQuery, options)) {
        if (filter.unread && msg.flags?.has("\\Seen")) continue;
        messages.push({ ...msg, id: `${mailbox.uidValidity}-${msg.uid}` });
      }
      return messages.sort((a, b) => timestamp(b) - timestamp(a) || b.uid - a.uid);
    }, signal);
  }

  read(account: MailConnection, password: string, id: string, signal?: AbortSignal): Promise<InboxMessage> {
    const [validity, uid, excess] = id.split("-");
    if (!validity || !uid || excess !== undefined || !UINT.test(validity) || !UINT.test(uid) || Number(uid) > 0xffffffff) {
      throw badRequest("Invalid mail message ID");
    }
    return this.inbox(account, password, async (client) => {
      if (!client.mailbox || client.mailbox.uidValidity.toString() !== validity) throw notFound("Mail message");
      const msg = await client.fetchOne(uid, messageQuery, { uid: true });
      if (!msg || msg.uid !== Number(uid)) throw notFound("Mail message");
      return { ...msg, id };
    }, signal);
  }

  private async inbox<T>(account: MailConnection, password: string, work: (client: ImapFlow) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const { host, port, username } = account;
    if (oauthOnly(host)) {
      throw badRequest("Outlook and Microsoft 365 IMAP require OAuth. Forward this mail to a compatible inbox and connect that inbox here.");
    }
    const deadline = AbortSignal.any([AbortSignal.timeout(TIMEOUT), ...(signal ? [signal] : [])]);
    let client: ImapFlow | undefined;
    const stop = () => client?.close();
    try {
      const addresses = await this.publicAddresses(host, deadline);
      deadline.throwIfAborted();
      // Pin the IP checked above. TLS still authenticates the original hostname.
      client = this.network.createClient({
        host: addresses.find((address) => isIP(address) === 4) ?? addresses[0]!,
        ...(!isIP(host) ? { servername: host } : {}),
        port, secure: true, tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
        auth: { user: username, pass: host === "imap.gmail.com" ? password.replace(/\s+/g, "") : password },
        logger: false, logRaw: false, disableAutoIdle: true, disableCompression: true, disableBinary: true,
        connectionTimeout: 8_000, greetingTimeout: 6_000, socketTimeout: 10_000,
        maxLineLength: 1024 * 1024, maxResponseSize: 2 * 1024 * 1024, maxLiteralSize: MAX_MAIL_SOURCE,
        maxResponseTokens: 16_000,
      });
      client.on("error", () => {});
      deadline.addEventListener("abort", stop, { once: true });
      await client.connect();
      const mailbox = await client.mailboxOpen("INBOX", { readOnly: true });
      if (!mailbox.readOnly) throw badRequest("The mail server did not open INBOX in read-only mode");
      return await work(client);
    } catch (error) {
      throw loginProblem(host, deadline.aborted ? deadline.reason : error);
    } finally {
      deadline.removeEventListener("abort", stop);
      client?.close();
    }
  }
}

const messageQuery = { uid: true, envelope: true, flags: true, internalDate: true, source: { start: 0, maxLength: MAX_MAIL_SOURCE } };

export function timestamp(msg: Pick<FetchMessageObject, "internalDate" | "envelope">): number {
  const value = msg.internalDate || msg.envelope?.date;
  return value ? new Date(value).getTime() || 0 : 0;
}
