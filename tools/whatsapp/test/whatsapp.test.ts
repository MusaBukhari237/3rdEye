import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "@thirdeye/tool-sdk";
import { createWhatsApp } from "../src/server.ts";
import { packetFrom } from "../src/connection.ts";

test("link, ingest, summarize, mark locally, and hide via a fake connection", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wa-test-"));
  const events: string[] = [];
  let modelCalls = 0;
  let callbacks: Parameters<NonNullable<Parameters<typeof createWhatsApp>[0]>>[2] | undefined;
  const tool = createWhatsApp(async (_ctx, _id, listeners) => {
    callbacks = listeners;
    listeners.qr("fake-qr");
    return { close() {}, async logout() {}, async media() { throw new Error("Unexpected media"); }, async send() { throw new Error("Unexpected send"); } };
  });
  const ctx = {
    dir, signal: new AbortController().signal, emit(name: string) { events.push(name); }, every() {},
    settings: { async get() { return { voice: false }; } },
    memory: { async search() { return []; } }, todos: { async list() { return []; } },
    ai: { async ask() { modelCalls++; return { line: "Needs a reply", detail: "Asks for a time", needs: "reply", day: "", todo_id: "", known: "" }; } },
    async status() {}, async badge() {},
  } as unknown as ToolContext;
  try {
    tool.start(ctx);
    tool.methods["link.start"](ctx, { name: "Fake" });
    await Promise.resolve();
    assert.ok(callbacks);
    callbacks.opened("15550100");
    const packet = packetFrom({
      key: { remoteJid: "15550101@s.whatsapp.net", id: "example", fromMe: false },
      messageTimestamp: Math.floor(Date.now() / 1000), pushName: "Test", message: { conversation: "What time?" },
    }, "15550100@s.whatsapp.net", true);
    assert.ok(packet);
    callbacks.messages([packet, packet]);
    const [chat] = await tool.methods.chats(ctx, {});
    assert.equal(chat.unread, 1);
    assert.equal((await tool.methods.messages(ctx, { chat_id: chat.id })).messages.length, 1);
    await tool.methods.refresh(ctx);
    assert.equal((await tool.methods.brief(ctx))?.needs.length, 1);
    assert.equal(modelCalls, 1);
    await tool.methods.read(ctx, { chat_ids: [chat.id] });
    assert.equal((await tool.methods.chats(ctx, { unread: true })).length, 0);
    await tool.methods.hide(ctx, { chat_id: chat.id, hidden: true });
    assert.deepEqual(await tool.methods.chats(ctx, {}), []);
    assert.equal((await tool.methods.brief(ctx))?.needs.length, 0);
    await tool.methods.refresh(ctx);
    assert.equal(modelCalls, 1);
    assert.ok(events.includes("link"));
  } finally {
    await tool.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
