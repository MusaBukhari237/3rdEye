import assert from "node:assert/strict";
import { test } from "node:test";
import { adapterFor, link, readSource, SignInRequired } from "../src/reader.ts";
import { captionText } from "../src/captions.ts";
import { cookieHeader, parseCookies } from "../src/cookies.ts";
import { fetchPage, isPrivateAddress, type FetchedPage } from "../src/web.ts";

const page = (url: string, text: string, contentType = "text/html"): FetchedPage =>
  ({ url, body: Buffer.from(text), contentType, charset: null });

test("blocks local URLs and special address ranges", async () => {
  for (const address of ["::1", "::ffff:127.0.0.1", "127.0.0.1", "192.168.0.1", "169.254.169.254", "100.64.1.1", "fe80::1", "2001:db8::2"]) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ["1.1.1.1", "2606:4700:4700::1111"]) assert.equal(isPrivateAddress(address), false, address);
  for (const url of ["http://127.1", "http://0x7f000001", "http://[::1]", "http://localhost", "http://sample.local", "http://example.com:443"]) {
    await assert.rejects(fetchPage(url, { maxBytes: 100 }));
  }
  assert.throws(() => link("https://a:b@example.com"));
  assert.throws(() => link("file:///private"));
  assert.equal(link("https://example.org/article?utm_medium=web&id=42#title").href, "https://example.org/article?id=42");
  assert.equal(adapterFor(link("https://youtube.com.example.net/")).id, "Web");
});

test("oEmbed metadata is partial, even when the article page fails", async () => {
  const calls: string[] = [];
  const value = await readSource("https://youtu.be/sample", { fetch: async (url) => {
    calls.push(url);
    if (url.includes("/oembed")) return page(url, '{"title":"Talk","author_name":"Example"}', "application/json");
    throw new Error("Could not open");
  } });
  assert.equal(calls.length, 2);
  assert.equal(value.coverage, "metadata");
  assert.equal(value.title, "Talk");
  assert.equal(value.text, "");
});

test("uses declared VTT captions without sending a session to the caption URL", async () => {
  const calls: { url: string; cookie: boolean }[] = [];
  const value = await readSource("https://example.com/a", { cookie: () => "test=1", fetch: async (url, options) => {
    calls.push({ url, cookie: Boolean(options.cookie) });
    return url.endsWith(".vtt")
      ? page(url, "WEBVTT\n\n00:01.100 --> 00:03.000\nThis is a caption.\n", "text/vtt")
      : page(url, '<html><head><title>Example</title></head><body><article>Article notes about the test clip.<video><track kind="captions" src="https://cdn.example.com/a.vtt"></video></article></body></html>');
  } });
  assert.deepEqual(calls.map((call) => call.cookie), [true, false]);
  assert.equal(value.coverage, "captions");
  assert.equal(value.text, "[00:01] This is a caption.");
});

test("ignores cue labels, style blocks, and repeated captions", () => {
  assert.equal(captionText("WEBVTT\n\nNOTE ignore\n\nstyle\n00:02.999 --> 00:03.000\n<b>One</b>\n\n00:03.000 --> 00:04.000\nOne"), "[00:02] One");
  assert.equal(captionText("unexpected"), "");
});

test("reads a bounded Reddit thread and labels what it saw", async () => {
  const value = await readSource("https://www.reddit.com/r/demo/comments/abc/test/", { fetch: async (url) => {
    assert.match(url, /abc\.json/);
    return page(url, JSON.stringify([{data:{children:[{data:{title:"Why test?", selftext:"For correctness.", author:"Example"}}]}},
      {data:{children:[{data:{body:"A useful reply.",author:"Other"}}]}}]), "application/json");
  } });
  assert.equal(value.coverage, "text");
  assert.match(value.text, /A useful reply/);
  assert.match(value.limitation, /limited/);
});

test("login pages cannot be filed as articles", async () => {
  await assert.rejects(readSource("https://www.instagram.com/p/abc/", { fetch: async () =>
    page("https://www.instagram.com/accounts/login/", "<title>Login</title><p>Sign in to view the post.</p>") }), SignInRequired);
});

test("cookies are filtered by site, host, expiry, path and protocol", () => {
  const raw = ["# Netscape HTTP Cookie File", "#HttpOnly_.instagram.com\tTRUE\t/p\tTRUE\t2000000000\tsession\tgreen",
    "www.instagram.com\tFALSE\t/\tTRUE\t0\thostOnly\tyes",
    ".instagram.com\tTRUE\t/\tTRUE\t1\texpired\told",
    ".example.com\tTRUE\t/\tTRUE\t0\tforeign\tno"].join("\n");
  const now = 1_900_000_000_000;
  const cookies = parseCookies(raw, "instagram.com", now);
  assert.equal(cookieHeader(cookies, new URL("https://www.instagram.com/p/a"), now), "session=green; hostOnly=yes");
  assert.equal(cookieHeader(cookies, new URL("https://www.instagram.com/private"), now), "hostOnly=yes");
  assert.equal(cookieHeader(cookies, new URL("https://cdn.instagram.com/p/a"), now), "session=green");
  assert.equal(cookieHeader(cookies, new URL("https://www.instagram.com.evil.test/p/a"), now), "");
  assert.equal(cookieHeader(cookies, new URL("http://www.instagram.com/p/a"), now), "");
});


test("a video's own words are chosen over translations", async () => {
  const { bestTrack, transcript, videoId } = await import("../src/youtube.ts");
  const tracks = [{ baseUrl: "", languageCode: "ar" }, { baseUrl: "auto", languageCode: "en", kind: "asr" }, { baseUrl: "written", languageCode: "en-US" }];
  assert.equal(bestTrack(tracks)?.baseUrl, "written");
  assert.equal(bestTrack(tracks.slice(0, 2))?.baseUrl, "auto");
  assert.equal(transcript('<?xml version="1.0"?><transcript><text start="1" dur="1">It&amp;#39;s</text><text start="61" dur="1">late</text></transcript>'), "[0:00] It's \n[1:00] late");
  assert.equal(videoId(new URL("https://youtu.be/aircAruvnKk?t=1")), "aircAruvnKk");
  assert.equal(videoId(new URL("https://www.youtube.com/shorts/aircAruvnKk")), "aircAruvnKk");
});
