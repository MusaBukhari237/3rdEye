import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CaptureWorker } from "../src/captures/worker.js";
import { silentLogger } from "../src/log.js";
import { createCapture, getCapture, updateCapture } from "../src/repo/captures.js";
import { testContext } from "./helpers.js";

let ctx: ReturnType<typeof testContext>;
let worker: CaptureWorker;

beforeEach(() => {
  ctx = testContext();
  worker = new CaptureWorker({ ...ctx, logger: silentLogger });
});
afterEach(async () => {
  worker.stop();
  await worker.idle();
  ctx.db.close();
});

const capture = (content: string) => createCapture(ctx.db, { kind: "text", content });
async function run() {
  worker.kick();
  await worker.idle();
}

it("processes oldest first at a timestamp tie and picks up captures added while it is busy", async () => {
  const first = capture("First item");
  const second = capture("Second item");
  const tie = ctx.db.prepare("UPDATE captures SET id = ?, created_at = ? WHERE id = ?");
  tie.run("zzz", first.created_at, first.id);
  tie.run("aaa", first.created_at, second.id);
  const seen: string[] = [];
  ctx.api.responder = (_id, input) => {
    const body = input.parts[0]!;
    if (body.type !== "text") throw new Error("Expected text");
    const value = /<capture>\n(.*?)\n<\/capture>/.exec(body.text)![1]!;
    seen.push(value);
    if (seen.length === 1) { capture("Added during first"); worker.kick(); }
    return { text: value };
  };
  await run();
  expect(seen).toEqual(["First item", "Second item", "Added during first"]);
  expect(getCapture(ctx.db, "zzz")).toMatchObject({ status: "processed", note: "First item" });
  expect(ctx.api.deletedSessions).toHaveLength(3);
});

it("tries the fallback with updated link guidance and saves its reply if capture_mark was omitted", async () => {
  const item = capture("Read https://example.test");
  ctx.api.responder = (_id, input) => input.model.providerID === "openai" ? { error: "primary failed" } : { text: "Added reading to-do" };
  await run();
  expect(ctx.api.prompts.map(({ input }) => input.model.providerID)).toEqual(["openai", "openrouter"]);
  expect(ctx.api.prompts[0]?.input.parts[0]).toMatchObject({ text: expect.stringContaining("Read this page: <link>") });
  expect(ctx.api.prompts[1]?.input.parts[0]).toMatchObject({ text: expect.stringContaining("Check what it already did") });
  expect(getCapture(ctx.db, item.id)).toMatchObject({ status: "processed", note: "Added reading to-do" });
});

it("keeps an agent's existing capture mark even if the response failed", async () => {
  const item = capture("Already acted");
  ctx.api.responder = () => {
    updateCapture(ctx.db, item.id, { status: "processed", note: "Brain marked this" });
    return { error: "reply failed" };
  };
  await run();
  expect(ctx.api.prompts).toHaveLength(1);
  expect(getCapture(ctx.db, item.id).note).toBe("Brain marked this");
});

it("leaves captures pending while OpenCode is down and records repeat failure", async () => {
  const item = capture("Try this");
  ctx.api.healthy = false;
  await run();
  expect(ctx.api.prompts).toHaveLength(0);
  ctx.api.healthy = true;
  ctx.api.responder = () => ({ error: "out of quota" });
  await run();
  await run();
  await run();
  expect(ctx.api.prompts).toHaveLength(4);
  expect(getCapture(ctx.db, item.id)).toMatchObject({ status: "new", note: expect.stringContaining("out of quota") });
});

it("continues with later captures when opening the first session fails", async () => {
  const first = capture("Session unavailable");
  const second = capture("Another capture");
  vi.spyOn(ctx.api, "createSession").mockRejectedValueOnce(new Error("no session"));
  await run();
  expect(getCapture(ctx.db, first.id).status).toBe("new");
  expect(getCapture(ctx.db, second.id).status).toBe("processed");
});
