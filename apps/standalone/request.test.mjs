import assert from "node:assert/strict";
import { test } from "node:test";
import { attemptLimiter } from "../web/app/login/rate-limit.ts";
import { clientAddress, sameOriginRequest, secureCookie } from "../web/app/api/proxy/request-security.ts";
import { publicOrigin, requestBoundary } from "./request.mjs";

function request(host, address = "192.168.8.21", extra = {}) {
  return { headers: { host, ...extra }, socket: { remoteAddress: address }, url: "/" };
}

const policy = { origin: null, trustedProxies: new Set(), desktop: false };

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
