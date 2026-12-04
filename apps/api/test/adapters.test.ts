/** The edges: web fetching, the OpenCode HTTP client, Gemini, config and dates. */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { createGeminiExtractor } from "../src/library/gemini.js";
import { detectPlatform } from "../src/library/platform.js";
import { fetchPage, isPrivateAddress, readableText } from "../src/library/web.js";
import { createOpencodeApi } from "../src/opencode/client.js";
import { describeNow, localDayBounds, parseDateInput } from "../src/time.js";

const requests: { method: string; url: string; auth: string; body: string }[] = [];
let server: Server;
let base: string;

const readAll = async (req: IncomingMessage) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  return body;
};

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = req.url!;
    requests.push({ method: req.method!, url, auth: req.headers.authorization ?? "", body: await readAll(req) });
    const json = (status: number, data: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (url === "/redirect") return res.writeHead(302, { location: "/article" }).end();
    if (url === "/loop") return res.writeHead(302, { location: "/loop" }).end();
    if (url === "/article") {
      res.writeHead(200, { "content-type": "text/html; charset=windows-1252" });
      const text = "<p>Caf\xe9 owners test one change at a time and write down what happened.</p>".repeat(6);
      return res.end(Buffer.from(`<html><head><title>Cafe</title></head><body><article>${text}</article></body></html>`, "latin1"));
    }
    if (url === "/big") return res.writeHead(200, { "content-type": "text/plain" }).end("x".repeat(5000));
    if (url.startsWith("/global/health")) return json(200, { healthy: true, version: "1.19.6" });
    if (url.startsWith("/global/dispose")) return json(200, true);
    if (url.startsWith("/session/ses_1/message")) return json(200, { info: { id: "m", role: "assistant" }, parts: [] });
    if (url.startsWith("/provider/google/oauth/authorize")) return json(200, { url: "u", method: "code", instructions: "i" });
    if (url.startsWith("/provider/google/oauth/callback")) return json(400, { name: "ProviderAuthOauthCallbackFailed", data: {} });
    if (url.startsWith("/auth/openrouter")) return json(200, true);
    if (url.startsWith("/event")) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write('data: {"type":"server.connected","properties":{}}\n\n');
      return res.end('data: {"type":"session.idle","properties":{"sessionID":"ses_1"}}\n\n');
    }
    json(404, { name: "NotFoundError", data: { message: "Session not found" } });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

describe("OpenCode client", () => {
  const api = () => createOpencodeApi({ url: base, password: "pw" });

  it("authenticates as opencode and sends prompts in the server's shape", async () => {
    expect(await api().health()).toBe(true);
    await api().prompt("ses_1", {
      agent: "brain",
      model: { providerID: "openai", modelID: "x" },
      parts: [{ type: "text", text: "hi" }],
    });
    const sent = requests.at(-1)!;
    expect(sent.method).toBe("POST");
    expect(sent.url).toBe("/session/ses_1/message");
    expect(sent.auth).toBe(`Basic ${Buffer.from("opencode:pw").toString("base64")}`);
    expect(JSON.parse(sent.body)).toEqual({
      agent: "brain",
      model: { providerID: "openai", modelID: "x" },
      parts: [{ type: "text", text: "hi" }],
    });
  });

  it("never sends `inputs` when starting a login", async () => {
    await api().oauthAuthorize("google", 0);
    expect(JSON.parse(requests.at(-1)!.body)).toEqual({ method: 0 });
  });

  it("sets and removes a provider key", async () => {
    await api().setApiKey("openrouter", "k");
    expect(JSON.parse(requests.at(-1)!.body)).toEqual({ type: "api", key: "k" });
    await api().removeAuth("openrouter");
    expect(requests.at(-1)!.method).toBe("DELETE");
  });

  it("turns server errors into OpencodeError with the status", async () => {
    await expect(api().messages("ses_missing")).rejects.toMatchObject({ status: 404, message: "Session not found" });
    await expect(api().oauthCallback("google", 0, "x")).rejects.toMatchObject({
      status: 400,
      message: "ProviderAuthOauthCallbackFailed",
    });
  });

  it("reads the event stream", async () => {
    const seen: string[] = [];
    for await (const event of await api().subscribe(new AbortController().signal)) seen.push(event.type);
    expect(seen).toEqual(["server.connected", "session.idle"]);
  });

  it("reports an unreachable server", async () => {
    const down = createOpencodeApi({ url: "http://127.0.0.1:1", password: "pw" });
    expect(await down.health()).toBe(false);
    await expect(down.listSessions()).rejects.toMatchObject({ status: 502 });
    await expect(async () => {
      for await (const _event of await down.subscribe(new AbortController().signal)) void _event;
    }).rejects.toThrow();
  });
});

describe("web pages", () => {
  const options = { maxBytes: 1_000_000, allowPrivate: true };

  it("follows redirects and decodes the page's charset", async () => {
    const page = await fetchPage(`${base}/redirect`, options);
    expect(page.url).toBe(`${base}/article`);
    const readable = readableText(page);
    expect(readable.title).toBe("Cafe");
    expect(readable.text).toContain("Café owners test one change at a time");
  });

  it("stops at size and redirect limits", async () => {
    await expect(fetchPage(`${base}/big`, { ...options, maxBytes: 1000 })).rejects.toThrow("larger than");
    await expect(fetchPage(`${base}/loop`, options)).rejects.toThrow("Too many redirects");
    await expect(fetchPage(`${base}/gone`, options)).rejects.toThrow("404");
  });

  it("refuses to read private addresses", async () => {
    for (const url of [`${base}/article`, "http://localhost/", "http://[::1]/", "http://169.254.169.254/latest"]) {
      await expect(fetchPage(url, { maxBytes: 10 }), url).rejects.toThrow("private network");
    }
    for (const ip of ["10.1.2.3", "172.20.0.2", "192.168.1.1", "::ffff:127.0.0.1", "fd00::1", "fe80::1", "0.0.0.0"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["93.184.216.34", "1.1.1.1", "2606:4700:4700::1111"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it("says when a page has no readable text", () => {
    const page = { url: base, contentType: "text/html", charset: null, body: Buffer.from("<div id=app></div>") };
    expect(() => readableText(page)).toThrow("Could not read any article text");
  });

  it("detects platforms by host, not by look-alike names", () => {
    expect(detectPlatform("https://m.youtube.com/shorts/x")).toBe("youtube");
    expect(detectPlatform("https://notyoutube.com/x")).toBe("web");
    expect(detectPlatform("https://youtube.com.evil.test/x")).toBe("web");
    expect(detectPlatform("https://x.com/a/status/1")).toBe("other");
    expect(detectPlatform("https://cdn.test/talk.mp3")).toBe("other");
  });
});

describe("Gemini extractor", () => {
  const fakeClient = (states: string[]) => {
    const file = () => ({ name: "files/1", uri: "https://files/1", mimeType: "video/mp4", state: states.shift() });
    return {
      files: { upload: vi.fn(async () => file()), get: vi.fn(async () => file()), delete: vi.fn(async () => ({})) },
      models: { generateContent: vi.fn(async () => ({ text: '{"summary":"s"}' })) },
    };
  };

  it("uploads a file, waits until it is ready, then deletes it", async () => {
    const client = fakeClient(["PROCESSING", "PROCESSING", "ACTIVE"]);
    const extractor = createGeminiExtractor("key", { client: client as never, pollMs: 1 });
    const reply = await extractor.extract({
      model: "m",
      prompt: "p",
      source: { kind: "file", path: "/tmp/a.mp4", mime: "video/mp4" },
    });
    expect(reply).toBe('{"summary":"s"}');
    expect(client.files.get).toHaveBeenCalledTimes(2);
    expect(client.files.delete).toHaveBeenCalledWith({ name: "files/1" });
    expect(client.models.generateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        model: "m",
        contents: [
          { role: "user", parts: [{ fileData: { fileUri: "https://files/1", mimeType: "video/mp4" } }, { text: "p" }] },
        ],
      }),
    );
  });

  it("passes a YouTube link as file data without uploading", async () => {
    const client = fakeClient([]);
    await createGeminiExtractor("key", { client: client as never }).extract({
      model: "m",
      prompt: "p",
      source: { kind: "youtube", url: "https://youtu.be/x" },
    });
    expect(client.files.upload).not.toHaveBeenCalled();
    expect(client.models.generateContent.mock.calls[0]).toMatchObject([
      { contents: [{ parts: [{ fileData: { fileUri: "https://youtu.be/x" } }, { text: "p" }] }] },
    ]);
  });

  it("fails when Gemini cannot process the upload", async () => {
    const client = fakeClient(["FAILED"]);
    await expect(
      createGeminiExtractor("key", { client: client as never }).extract({
        model: "m",
        prompt: "p",
        source: { kind: "file", path: "a", mime: "video/mp4" },
      }),
    ).rejects.toThrow("could not process");
    expect(client.files.delete).toHaveBeenCalled();
  });
});

describe("configuration", () => {
  const env = { API_TOKEN: "a".repeat(20), MCP_TOKEN: "b".repeat(20), OPENCODE_SERVER_PASSWORD: "pw" };

  it("applies defaults and treats empty values as unset", () => {
    expect(loadConfig({ ...env, GEMINI_API_KEY: "", VAPID_PUBLIC_KEY: "x" })).toMatchObject({
      opencodeUrl: "http://opencode:4096",
      dataDir: "/data",
      vaultDir: "/vault",
      port: 8080,
      geminiApiKey: null,
      vapid: null,
    });
  });

  it("refuses missing, short or shared tokens", () => {
    expect(() => loadConfig({})).toThrow(/API_TOKEN[\s\S]*MCP_TOKEN[\s\S]*OPENCODE_SERVER_PASSWORD/);
    expect(() => loadConfig({ ...env, API_TOKEN: "short" })).toThrow("at least 16");
    expect(() => loadConfig({ ...env, MCP_TOKEN: env.API_TOKEN })).toThrow("different");
    expect(() => loadConfig({ ...env, VAPID_SUBJECT: "me@example.com" })).toThrow("mailto:");
  });
});

describe("dates", () => {
  const morning = { hour: 9, minute: 0, second: 0 };

  it("parses offsets, naive times and bare dates", () => {
    const parse = (value: string) => parseDateInput(value, "Asia/Karachi", morning);
    expect(parse("2026-12-01T09:00:00Z")).toBe("2026-12-01T09:00:00.000Z");
    expect(parse("2026-12-01T09:00:00.5+05:00")).toBe("2026-12-01T04:00:00.500Z");
    expect(parse("2026-12-01 09:00 -0330")).toBe("2026-12-01T12:30:00.000Z");
    expect(parse("2026-12-01T09:00")).toBe("2026-12-01T04:00:00.000Z");
    expect(parse("2026-12-01")).toBe("2026-12-01T04:00:00.000Z");
    for (const bad of ["", "tomorrow", "2026-13-01", "2026-12-01T25:00", "01/12/2026", "2026-12-01T09:00+99:00"]) {
      expect(parse(bad), bad).toBeNull();
    }
  });

  it("handles daylight-saving days", () => {
    const { start, end } = localDayBounds(new Date("2026-03-29T12:00:00Z"), "Europe/London");
    expect(start.toISOString()).toBe("2026-03-29T00:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-29T23:00:00.000Z");
  });

  it("describes now in a timezone", () => {
    expect(describeNow(new Date("2026-12-01T20:30:00Z"), "Asia/Karachi")).toMatchObject({
      local: "2026-12-02T01:30:00+05:00",
      weekday: "Wednesday",
    });
  });
});
