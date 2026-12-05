import { parseHTML } from "linkedom";
import { getDocumentProxy } from "unpdf";
import { captionText } from "./captions.ts";
import { readVideo, videoId } from "./youtube.ts";

export class SignInRequired extends Error {}
import { fetchPage, readableText, type FetchedPage } from "./web.ts";

export type Coverage = "text" | "captions" | "metadata";
export interface Source {
  url: string;
  site: string;
  title: string;
  author: string;
  text: string;
  coverage: Coverage;
  limitation: string;
}
interface Adapter {
  id: string;
  hosts: string[];
  needs: "text" | "media" | "document" | "feed";
  endpoint?: (url: URL) => URL | undefined;
}
function endpoint(base: string, key: string, value: string): URL {
  const url = new URL(base);
  url.searchParams.set(key, value);
  return url;
}
const oembed = (base: string) => (url: URL) => endpoint(base, "url", url.href);
const adapters: Adapter[] = [
  { id: "YouTube", hosts: ["youtube.com", "youtu.be", "youtube-nocookie.com"], needs: "media", endpoint: oembed("https://www.youtube.com/oembed?format=json") },
  { id: "Instagram", hosts: ["instagram.com", "instagr.am"], needs: "media" },
  { id: "TikTok", hosts: ["tiktok.com"], needs: "media", endpoint: oembed("https://www.tiktok.com/oembed") },
  { id: "X", hosts: ["x.com", "twitter.com"], needs: "media", endpoint: oembed("https://publish.twitter.com/oembed?omit_script=true&dnt=true") },
  { id: "Reddit", hosts: ["reddit.com", "redd.it"], needs: "text", endpoint: (url) => {
    const match = /^\/r\/[^/]+\/comments\/[a-z0-9]+/i.exec(url.pathname);
    return match ? new URL(match[0] + ".json?limit=12&depth=2", "https://www.reddit.com") : undefined;
  } },
  { id: "Facebook", hosts: ["facebook.com", "fb.watch"], needs: "media" },
  { id: "LinkedIn", hosts: ["linkedin.com"], needs: "text" },
  { id: "Threads", hosts: ["threads.net", "threads.com"], needs: "text" },
  { id: "Bluesky", hosts: ["bsky.app"], needs: "text", endpoint: (url) => {
    const match = /^\/profile\/([a-z0-9.:%-]+)\/post\/([a-z0-9]+)\/?$/i.exec(url.pathname);
    if (!match) return;
    return endpoint("https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?depth=2&parentHeight=2", "uri", `at://${decodeURIComponent(match[1]!)}/app.bsky.feed.post/${match[2]}`);
  } },
  { id: "Hacker News", hosts: ["news.ycombinator.com"], needs: "text" },
  { id: "GitHub", hosts: ["github.com"], needs: "text" },
  { id: "Substack", hosts: ["substack.com"], needs: "text" },
  { id: "Medium", hosts: ["medium.com"], needs: "text" },
  { id: "Google Docs", hosts: ["docs.google.com"], needs: "document", endpoint: (url) => {
    const match = /^\/document\/d\/([a-zA-Z0-9_-]+)(?:\/|$)/.exec(url.pathname);
    return match && match[1] !== "e" ? new URL(`https://docs.google.com/document/d/${match[1]}/export?format=txt`) : undefined;
  } },
  { id: "Apple Podcasts", hosts: ["podcasts.apple.com"], needs: "feed", endpoint: (url) => {
    const id = /\/id(\d+)(?:\/|$)/.exec(url.pathname)?.[1];
    return id ? endpoint("https://itunes.apple.com/lookup?entity=podcast", "id", id) : undefined;
  } },
  { id: "Spotify", hosts: ["open.spotify.com"], needs: "media", endpoint: oembed("https://open.spotify.com/oembed") },
  { id: "Vimeo", hosts: ["vimeo.com"], needs: "media", endpoint: oembed("https://vimeo.com/api/oembed.json") },
  { id: "Loom", hosts: ["loom.com"], needs: "media", endpoint: oembed("https://www.loom.com/v1/oembed") },
];
const website: Adapter = { id: "Web", hosts: [], needs: "text" };
const hostMatches = (host: string, root: string) => host === root || host.endsWith("." + root);
export function adapterFor(url: URL): Adapter {
  return adapters.find((entry) => entry.hosts.some((host) => hostMatches(url.hostname.replace(/\.$/, ""), host))) ?? website;
}
export function link(raw: unknown): URL {
  if (typeof raw !== "string" || raw.length > 4096) throw new Error("Paste a valid website link.");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("Paste a valid website link."); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) {
    throw new Error("Use a public website link without login details or a custom port.");
  }
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.hash = "";
  return url;
}
const clean = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 40_000) : "";
function unhtml(value: unknown) {
  return clean(parseHTML("<article>" + clean(value) + "</article>").document.querySelector("article")?.textContent);
}

function fromJson(site: string, data: any): Partial<Source> | undefined {
  if (site === "Bluesky" && data?.thread?.post?.record?.text) {
    const posts: string[] = [];
    function visit(root: any, depth: number) {
      if (depth > 2 || posts.length >= 20 || !root?.post) return;
      const author = clean(root.post.author?.handle);
      const body = clean(root.post.record?.text);
      if (body) posts.push(author + ": " + body);
      if (Array.isArray(root.replies)) for (const reply of root.replies.slice(0, 12)) visit(reply, depth + 1);
    }
    visit(data.thread, 0);
    return { title: clean(data.thread.post.record.text).slice(0, 100), author: clean(data.thread.post.author?.handle),
      text: posts.join("\n\n"), coverage: "text", limitation: "Includes a limited set of replies. Pictures and video were not read." };
  }
  if (site === "Reddit" && Array.isArray(data)) {
    const post = data[0]?.data?.children?.[0]?.data;
    if (!post?.title) return;
    const replies: string[] = [];
    function visit(children: any, depth: number) {
      if (depth > 2 || !Array.isArray(children)) return;
      for (const reply of children.slice(0, 12)) {
        const body = clean(reply?.data?.body);
        if (!body || replies.length >= 20) continue;
        replies.push(clean(reply.data.author) + ": " + body);
        visit(reply.data.replies?.data?.children, depth + 1);
      }
    }
    visit(data[1]?.data?.children, 0);
    return { title: clean(post.title), author: clean(post.author), text: [post.title, clean(post.selftext), ...replies].filter(Boolean).join("\n\n"),
      coverage: "text", limitation: "Includes a limited set of comments. Linked media and articles were not read." };
  }
  const description = unhtml(data?.html && site === "X" ? data.html : data?.description);
  const title = clean(data?.title);
  const author = clean(data?.author_name);
  if (site === "X" && description) return { title: description.slice(0, 100), author, text: description,
    coverage: "text", limitation: "Only the linked post. Replies, the rest of the thread, and media were not read." };
  if (title || description) return { title, author, text: description, coverage: "metadata", limitation: "Only the public description was available. The media was not read." };
}

async function fromPage(page: FetchedPage, adapter: Adapter, signal: AbortSignal): Promise<Partial<Source>> {
  if (page.contentType === "application/pdf" || page.body.subarray(0, 5).toString() === "%PDF-") {
    const pdf = await getDocumentProxy(Uint8Array.from(page.body), {
      maxImageSize: 4_000_000, useSystemFonts: false, useWorkerFetch: false,
    });
    try {
      const size = Math.min(pdf.numPages, 20);
      const pages: string[] = [];
      let length = 0;
      for (let i = 1; i <= size && length < 40_000; i++) {
        signal.throwIfAborted();
        const content = await (await pdf.getPage(i)).getTextContent();
        const text = content.items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("").trim();
        if (text) pages.push(`[Page ${i}]\n${text}`);
        length += text.length;
      }
      if (!pages.length) throw new Error("This PDF has no text layer. Open the original for scanned pages.");
      return {
        title: decodeURIComponent(new URL(page.url).pathname.split("/").at(-1) || "PDF document"),
        text: pages.join("\n\n"),
        limitation: pdf.numPages > size || length >= 40_000 ? "Read an excerpt of the PDF text. Images were not read." : "Read the PDF text layer. Images were not read.",
      };
    } finally { await pdf.loadingTask.destroy(); }
  }
  if (/^(audio|video|image)\//.test(page.contentType)) throw new Error("This file has no readable text. Open the original link for the media.");
  if (/rss|atom|xml/.test(page.contentType)) {
    const { document } = parseHTML(page.body.toString());
    const items = [...document.querySelectorAll("item, entry")].slice(0, 15);
    const title = clean(document.querySelector("channel > title, feed > title")?.textContent);
    if (!items.length) throw new Error("This feed has no readable entries.");
    return { title, text: items.map((item) => [clean(item.querySelector("title")?.textContent),
      unhtml(item.querySelector("description, summary")?.textContent)].filter(Boolean).join("\n")).join("\n\n"),
      coverage: "metadata", limitation: "The first 15 feed entries and their descriptions. No episodes were played." };
  }
  if (!/^(text\/|application\/xhtml\+xml)/.test(page.contentType)) throw new Error("This link did not return a readable page.");
  const { document } = parseHTML(page.body.toString());
  const meta = (key: string) => clean(document.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute("content"));
  const title = meta("og:title") || clean(document.querySelector("title")?.textContent);
  if (/\/accounts\/login|\/login(?:\/|$)|\/uas\/|\/signin(?:\/|$)/i.test(new URL(page.url).pathname)
      || /^(log in|sign in|access denied|just a moment|verify you are human|before you continue)/i.test(title)) {
    throw new SignInRequired("This site asks you to sign in or confirm access. Open the original link.");
  }
  if (adapter.needs === "media" || adapter.needs === "feed") {
    const description = meta("og:description") || meta("description");
    if ((!title && !description) || new RegExp("^" + adapter.id + "$", "i").test(title) && !description) {
      throw new Error("This site did not provide the post or its description. Open the original link.");
    }
    return { title, text: description, coverage: "metadata", limitation: "Only the page description was available. The media was not read." };
  }
  const reader = readableText(page);
  if (/^(enable javascript|you need to enable javascript)/i.test(reader.text.trim())) {
    throw new Error("This page needs a browser to load its content. Open the original link.");
  }
  return { ...reader, title: reader.title || title };
}

export async function readSource(raw: unknown, options: { signal?: AbortSignal; fetch?: typeof fetchPage; cookie?: (url: URL) => string } = {}): Promise<Source> {
  const url = link(raw);
  const adapter = adapterFor(url);
  const fetch = options.fetch ?? fetchPage;
  const signal = options.signal ? AbortSignal.any([AbortSignal.timeout(25_000), options.signal]) : AbortSignal.timeout(25_000);
  const request = (target: URL, useCookie = false) => fetch(target.href, { maxBytes: 2 * 1024 * 1024, signal, cookie: useCookie ? options.cookie : undefined });
  const finish = (data: Partial<Source>): Source => ({
    url: url.href, site: adapter.id, title: clean(data.title).slice(0, 240) || url.hostname,
    author: clean(data.author).slice(0, 240), text: clean(data.text), coverage: data.coverage ?? "text",
    limitation: data.limitation ?? "",
  });
  const video = adapter.id === "YouTube" ? videoId(url) : undefined;
  if (video) {
    try {
      const data = await readVideo(video, (target, post) => fetch(target, { maxBytes: 4 * 1024 * 1024, signal, ...(post ? { post } : {}) }));
      if (data) return finish(data);
    } catch { signal.throwIfAborted(); }
  }
  const better = adapter.endpoint?.(url);
  let fallback: Source | undefined;
  if (better && !options.cookie) {
    try {
      const page = await request(better);
      if (adapter.id === "Google Docs") return finish({ ...readableText(page), title: "Google document" });
      const json = JSON.parse(page.body.toString());
      if (adapter.id === "Apple Podcasts") {
        const feed = json?.results?.[0]?.feedUrl;
        // An episode link must not be summarized from unrelated entries elsewhere in the feed.
        if (typeof feed === "string" && !url.searchParams.has("i")) return finish(await fromPage(await request(link(feed)), adapter, signal));
      } else {
        const data = fromJson(adapter.id, json);
        if (data?.coverage === "text") return finish(data);
        if (data) fallback = finish(data);
      }
    } catch { signal.throwIfAborted(); }
  }
  try {
    const page = await request(url, true);
    const data = await fromPage(page, adapter, signal);
    if (page.contentType === "text/html") {
      const { document } = parseHTML(page.body.toString());
      const tracks = [...document.querySelectorAll("track[kind=captions], track[kind=subtitles]")];
      const track = tracks.find((item) => item.hasAttribute("default")) ?? tracks[0];
      const src = track?.getAttribute("src");
      if (src) {
        try {
          const captions = await request(link(new URL(src, page.url).href));
          const text = captionText(captions.body.toString());
          if (text) return finish({ ...data, text, coverage: "captions", limitation: "Read the caption track. Pictures and uncaptioned sound were not assessed." });
        } catch { signal.throwIfAborted(); }
      }
    }
    return finish(data);
  } catch (error) {
    if (fallback && !signal.aborted) return fallback;
    throw error;
  }
}

