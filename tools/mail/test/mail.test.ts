import test from "node:test";
import assert from "node:assert/strict";
import { decode, guess, safeBody, trimReply } from "../src/imap.ts";

test("quoted text does not go into a mail preview", () => {
  assert.equal(trimReply("New line\n> earlier\nOn Tuesday, Mary wrote:\nOld line"), "New line");
});

test("HTML displays explicit links and drops active content and remote pictures", () => {
  const body = safeBody('<p style="background:url(https://example.test/a)" onclick="run()">Hello</p><form><input></form><svg><script>bad</script></svg><img src="https://example.test/track"><a href="javascript:bad()">No</a><a href="https://example.test/page">Yes</a>');
  assert.equal(body.remote, true);
  assert.match(body.html, /target="_blank"/);
  assert.doesNotMatch(body.html, /track|javascript:|background:|onclick|<form|<svg|bad/);
});

test("recorded MIME yields a scoped ID and detects mailing-list noise", async () => {
  const { mail, noise } = await decode("account", 10n, {
    uid: 21, seq: 1, internalDate: new Date("2026-12-01"), flags: new Set(["\\Seen"]),
    envelope: { subject: "December news", from: [{ name: "News", address: "news@example.test" }] },
    source: Buffer.from("From: news@example.test\r\nList-Unsubscribe: <https://example.test/unsubscribe>\r\nContent-Type: text/plain\r\n\r\nA short update.\r\n"),
  });
  assert.equal(mail.id, "account:10:21");
  assert.equal(mail.preview, "A short update.");
  assert.equal(mail.unread, false);
  assert.equal(noise, true);
});

test("personal Outlook setup points to Apps", async () => {
  const provider = await guess("test@outlook.com");
  assert.equal(provider.sign_in, "not-possible");
  assert.match(provider.note, /Settings.*Apps/);
});
