import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { attemptLimiter } from "../web/app/login/rate-limit.ts";
import { clientAddress, sameOriginRequest, secureCookie } from "../web/app/api/proxy/request-security.ts";
import { directApiPath, passThrough, publicOrigin, requestBoundary } from "./request.mjs";

function request(host, address = "192.168.8.21", extra = {}) {
  return { headers: { host, ...extra }, socket: { remoteAddress: address }, url: "/" };
}

const policy = { origin: null, trustedProxies: new Set(), desktop: false };

test("only the MCP endpoint and ordinary signed tool paths bypass the web router", () => {
  for (const target of ["/mcp", "/mcp?x=1", "/t/kit/v1.css", "/t/signed/my-tool/images/my%20image.png"]) {
    assert.equal(directApiPath(target), true, target);
  }
  for (const target of ["/files", "/mcp/", "/t/../files", "/t/%2e%2e/files", "/t/%252e%252e/files", "/t/%2Ffiles", "/t/%5cfiles"]) {
    assert.equal(directApiPath(target), false, target);
  }
});

test("the standalone ingress preserves MCP headers and streams the body without exposing the web cookie", async () => {
  const api = createServer(async (request, response) => {
    assert.equal(request.url, "/mcp?client=test");
    assert.equal(request.headers.authorization, "Bearer test-client");
    assert.equal(request.headers["mcp-session-id"], "test-session");
    assert.equal(request.headers.cookie, undefined);
    let bytes = 0;
    for await (const chunk of request) bytes += chunk.length;
    response.writeHead(202, { "mcp-session-id": "response-session" }).end(String(bytes));
  });
  const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
  const port = await listen(api);
  const ingress = createServer((request, response) => passThrough(request, response, port));
  const external = await listen(ingress);
  try {
    const response = await fetch(`http://127.0.0.1:${external}/mcp?client=test`, {
      method: "POST",
      headers: { authorization: "Bearer test-client", "mcp-session-id": "test-session", cookie: "web=private" },
      body: Buffer.alloc(3 * 1024 * 1024),
    });
    assert.equal(response.status, 202);
    assert.equal(response.headers.get("mcp-session-id"), "response-session");
    assert.equal(await response.text(), String(3 * 1024 * 1024));
  } finally {
    ingress.closeAllConnections();
    api.closeAllConnections();
    ingress.close();
    api.close();
  }
});

test("accepts LAN, loopback and IPv6 addresses and refuses unconfigured DNS names", () => {
  for (const host of ["192.168.8.13:4321", "127.0.0.1:4321", "localhost:4321", "[::1]:4321"]) {
    assert.equal(requestBoundary(request(host), policy, true), true);
  }
  for (const host of ["rebound.example:4321", "localhost@rebound.example", "localhost:70000", "localhost , other"]) {
    assert.equal(requestBoundary(request(host), policy, true), false);
  }
  assert.equal(requestBoundary(request("127.0.0.1:4321"), { ...policy, desktop: true }, false), false);
  assert.equal(requestBoundary(request("127.0.0.1:4321", "::ffff:127.0.0.1"), { ...policy, desktop: true }, false), true);
});

test("replaces forged setup, forwarded protocol and address headers at direct ingress", () => {
  const incoming = request("192.168.8.13:4321", "192.168.8.21", {
    "x-thirdeye-setup": "complete",
    "x-thirdeye-protocol": "https",
    "x-forwarded-proto": "https",
    "x-forwarded-host": "evil.example",
    "x-forwarded-for": "255.1.2.3",
    "x-real-ip": "203.0.113.3",
  });
  assert.equal(requestBoundary(incoming, policy, true), true);
  assert.equal(incoming.headers["x-thirdeye-setup"], "required");
  assert.equal(incoming.headers["x-thirdeye-protocol"], "http");
  assert.equal(incoming.headers["x-thirdeye-client"], "192.168.8.21");
  assert.equal(incoming.headers["x-forwarded-host"], "192.168.8.13:4321");
  assert.equal(incoming.headers["x-real-ip"], undefined);
});

test("uses HTTPS and the rightmost address only for a configured proxy peer", () => {
  const incoming = request("eye.example", "::ffff:192.168.8.21", {
    "x-forwarded-proto": "https", "x-forwarded-for": "203.0.113.100, 198.51.100.2",
  });
  const proxied = { ...policy, origin: publicOrigin("https://eye.example"), trustedProxies: new Set(["192.168.8.21"]) };
  assert.equal(requestBoundary(incoming, proxied, false), true);
  assert.equal(incoming.headers["x-thirdeye-protocol"], "https");
  assert.equal(incoming.headers["x-thirdeye-client"], "198.51.100.2");
  assert.equal(requestBoundary(request("eye.example", "192.168.8.22", { "x-forwarded-proto": "https" }), proxied, false), false);
});

test("the cookie tracks trusted transport and mutations require their own origin", () => {
  const original = process.env.THIRDEYE_STANDALONE;
  const nodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    process.env.THIRDEYE_STANDALONE = "1";
    const headers = new Headers({
      host: "192.168.8.13:4321", origin: "http://192.168.8.13:4321",
      "x-thirdeye-protocol": "http", "x-thirdeye-client": "192.168.8.21",
    });
    assert.equal(secureCookie(headers), false);
    assert.equal(sameOriginRequest(headers), true);
    assert.equal(clientAddress(headers), "192.168.8.21");
    headers.set("origin", "http://192.168.8.13:9000");
    assert.equal(sameOriginRequest(headers), false);
    headers.set("origin", "https://192.168.8.13:4321");
    headers.set("x-thirdeye-protocol", "https");
    assert.equal(secureCookie(headers), true);
    assert.equal(sameOriginRequest(headers), true);
    headers.set("sec-fetch-site", "same-site");
    assert.equal(sameOriginRequest(headers), false);
    delete process.env.THIRDEYE_STANDALONE;
    headers.set("x-thirdeye-protocol", "http");
    assert.equal(secureCookie(headers), true);
  } finally {
    if (original === undefined) delete process.env.THIRDEYE_STANDALONE;
    else process.env.THIRDEYE_STANDALONE = original;
    if (nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = nodeEnv;
  }
});

test("concurrent login attempts consume the shared client budget; other peers keep their own", () => {
  let now = 12_000;
  const limiter = attemptLimiter(10, () => now);
  for (let attempt = 0; attempt < 10; attempt++) assert.equal(limiter.take("client"), true);
  assert.equal(limiter.take("client"), false);
  assert.equal(limiter.take("other"), true);
  limiter.clear("other");
  assert.equal(limiter.take("other"), true);
  now += 15 * 60_000;
  assert.equal(limiter.take("client"), true);
});
