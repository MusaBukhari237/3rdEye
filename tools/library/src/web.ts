import { lookup } from "node:dns/promises";
import { Agent, fetch as guardedFetch } from "undici";
import { BlockList, isIP } from "node:net";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;
const MAX_TEXT = 40_000;
const MIN_TEXT = 12;
const USER_AGENT = "Mozilla/5.0 (compatible; 3rdEyeLibrary/1.0)";

const privateRanges = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001::", 23],
  ["3fff::", 20],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  privateRanges.addSubnet(network, prefix, "ipv6");
}

const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export function isPrivateAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0 || (family === 6 && !globalV6.check(address, "ipv6"))) return true;
  // BlockList also matches IPv4-mapped IPv6 addresses against the IPv4 rules.
  return privateRanges.check(address, family === 4 ? "ipv4" : "ipv6");
}

/**
 * Refuse addresses on this machine or its private network (the OpenCode container, cloud metadata),
 * so a shared link cannot be used to read them.
 */
export async function assertPublicUrl(url: URL, signal?: AbortSignal): Promise<void> {
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    throw new Error("Only http and https links are supported");
  }
  signal?.throwIfAborted();
  if (url.port) throw new Error("Use a public website link without a custom port");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!isIP(host)) {
    if (!host.includes(".") || /\.(localhost|local|internal|home\.arpa)\.?$/i.test(host)) {
      throw new Error("This link points to a private network");
    }
    return;
  }
  const addresses = [host];
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error(`${url.hostname} points to a private network address`);
}

// Check the DNS answers the socket actually uses, rather than resolving twice with an unchecked
// second lookup. Literal IPs are checked by assertPublicUrl before every redirect hop.
const publicDispatcher = new Agent({ connect: { lookup(hostname, options, callback) {
  lookup(hostname, { all: true, family: options.family as 0 | 4 | 6 | undefined }).then((addresses) => {
    if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
      callback(new Error("The host points to a private network address"), "", 0);
      return;
    }
    if (options.all) {
      (callback as unknown as (error: null, results: typeof addresses) => void)(null, addresses);
      return;
    }
    callback(null, addresses[0]!.address, addresses[0]!.family);
  }, (error: NodeJS.ErrnoException) => callback(error, "", 0));
} } });

export interface FetchedPage {
  url: string;
  /** Media type without parameters, lower case. */
  contentType: string;
  charset: string | null;
  body: Buffer;
}

export interface FetchOptions {
  maxBytes: number;
  cookie?: (url: URL) => string;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** JSON to send instead of only asking. */
  post?: string;
}

/** Some networks drop a connection now and then. That isn't the site's answer, so it is asked again. */
export async function fetchPage(url: string, options: FetchOptions): Promise<FetchedPage> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchOnce(url, options);
    } catch (error) {
      const code = (error as { cause?: { code?: string } }).cause?.code ?? "";
      if (attempt >= 5 || options.signal?.aborted || !/^(ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT|EAI_AGAIN)$/.test(code)) {
        if (code) throw new Error("The site didn't answer. Check your connection and try again.");
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, attempt * 400));
    }
  }
}

async function fetchOnce(url: string, options: FetchOptions): Promise<FetchedPage> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
  let current = new URL(url);
  const origin = current.origin;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicUrl(current, signal);
    const cookie = origin === current.origin && current.protocol === "https:" ? options.cookie?.(current) : "";
    const response = await guardedFetch(current, {
      dispatcher: publicDispatcher,
      redirect: "manual",
      signal,
      ...(options.post ? { method: "POST", body: options.post } : {}),
      headers: { ...(options.post ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml,application/json,application/xml,application/pdf,text/plain,*/*;q=0.5" },
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`The page answered ${response.status} ${response.statusText}`);
    }

    const tooBig = () => new Error(`The file is larger than ${Math.round(options.maxBytes / 1_048_576)} MB`);
    if (Number(response.headers.get("content-length") ?? 0) > options.maxBytes) {
      await response.body?.cancel();
      throw tooBig();
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > options.maxBytes) throw tooBig();
      chunks.push(chunk);
    }
    const header = response.headers.get("content-type") ?? "";
    return {
      url: current.href,
      contentType: header.split(";")[0]!.trim().toLowerCase(),
      charset: /charset=["']?([\w-]+)/i.exec(header)?.[1] ?? null,
      body: Buffer.concat(chunks),
    };
  }
  throw new Error("Too many redirects");
}

function decode(page: FetchedPage): string {
  const charset =
    page.charset ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(page.body.subarray(0, 4096).toString("latin1"))?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(page.body);
  } catch {
    return new TextDecoder().decode(page.body);
  }
}

export interface ReadablePage {
  title: string;
  author: string;
  text: string;
}

/** The article text of an HTML (or plain text) page. */
export function readableText(page: FetchedPage, minimum = MIN_TEXT): ReadablePage {
  const source = decode(page);
  let result: ReadablePage;
  if (page.contentType.startsWith("text/plain") || page.contentType === "text/markdown") {
    result = { title: "", author: "", text: source };
  } else {
    const { document } = parseHTML(source);
    const fallbackTitle = document.querySelector("title")?.textContent?.trim() ?? "";
    // Readability rewrites the document, so give it its own copy.
    const article = new Readability(parseHTML(source).document as never).parse();
    let text = article?.textContent ?? "";
    if (text.trim().length < minimum) {
      for (const node of document.querySelectorAll("script, style, noscript, nav, header, footer, svg")) {
        node.remove();
      }
      const body = document.querySelector("body")?.textContent ?? "";
      if (body.trim().length > text.trim().length) text = body;
    }
    result = { title: article?.title || fallbackTitle, author: article?.byline ?? "", text };
  }
  result.text = result.text
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  if (result.text.length < minimum) {
    throw new Error("Could not read any article text from this page (it may need a login or JavaScript)");
  }
  if (result.text.length > MAX_TEXT) result.text = `${result.text.slice(0, MAX_TEXT)}\n[text cut off]`;
  return result;
}
