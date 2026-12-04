/** The MCP server through its real HTTP endpoint, with the official MCP client. */
import { serve, type ServerType } from "@hono/node-server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCapture } from "../src/repo/captures.js";
import { getLibraryItem, queueUrl } from "../src/repo/library.js";
import { API_TOKEN, MCP_TOKEN, testContext } from "./helpers.js";

const ctx = testContext();
let server: ServerType;
let url: URL;
let client: Client;

beforeAll(async () => {
  const port = await new Promise<number>((resolve) => {
    server = serve({ fetch: ctx.app.fetch, port: 0, hostname: "127.0.0.1" }, (info) => resolve(info.port));
  });
  url = new URL(`http://127.0.0.1:${port}/mcp`);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${MCP_TOKEN}` } } }),
  );
});

afterAll(async () => {
  await client.close();
  server.close();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as {
    content: { type: string; text: string }[];
    isError?: boolean;
  };
  const text = result.content[0]!.text;
  return { isError: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
}

describe("MCP /mcp", () => {
  it("rejects a missing or wrong token, including the API token", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    for (const authorization of [undefined, "Bearer nope", `Bearer ${API_TOKEN}`]) {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(authorization ? { authorization } : {}),
        },
        body,
      });
      expect(res.status, authorization).toBe(401);
    }
  });

  it("answers 405 to GET and DELETE (stateless)", async () => {
    for (const method of ["GET", "DELETE"]) {
      const res = await fetch(url, { method, headers: { authorization: `Bearer ${MCP_TOKEN}` } });
      expect(res.status).toBe(405);
    }
  });

  it("exposes exactly the contract's tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "todo_list",
        "todo_add",
        "todo_update",
        "todo_complete",
        "todo_delete",
        "memory_list",
        "memory_read",
        "memory_search",
        "memory_write",
        "memory_append",
        "heartbeat_finding",
        "capture_list",
        "capture_mark",
        "library_add",
        "library_list",
        "library_update",
        "mail_list",
        "mail_read",
        "now",
      ].sort(),
    );
    const add = tools.find((t) => t.name === "todo_add")!;
    expect(add.inputSchema.required).toEqual(["title"]);
    expect(Object.keys(add.inputSchema.properties!)).toEqual(
      expect.arrayContaining(["title", "description", "project", "priority", "due_at", "remind_at", "gist", "cover", "stage", "steps", "repeat"]),
    );
  });

  it("adds, lists, updates and completes todos", async () => {
    const added = await call("todo_add", {
      title: "Email Sara",
      description: "Re: contract",
      priority: 1,
      due_at: "2026-12-10T15:00",
    });
    expect(added.data).toMatchObject({ title: "Email Sara", source: "brain", due_at: "2026-12-10T10:00:00.000Z" });
    const hq = await call("todo_add", { title: "From HQ", source: "hq" });
    expect(hq.data.source).toBe("hq");

    const listed = await call("todo_list", { q: "contract" });
    expect(listed.data).toMatchObject({ count: 1, items: [{ id: added.data.id }] });

    const updated = await call("todo_update", { id: added.data.id, project: "Legal", due_at: null });
    expect(updated.data).toMatchObject({ project: "Legal", due_at: null, title: "Email Sara", priority: 1 });

    const completed = await call("todo_complete", { id: added.data.id });
    expect(completed.data.status).toBe("done");
    expect((await call("todo_list")).data.count).toBe(1);
    expect((await call("todo_list", { status: "all" })).data.count).toBe(2);

    // The REST API sees the same data.
    const rest = await ctx.request("GET", "/todos?status=done");
    expect(rest.body).toMatchObject([{ id: added.data.id }]);
  });

  it("reports mistakes as tool errors", async () => {
    const missing = await call("todo_complete", { id: "nope" });
    expect(missing).toMatchObject({ isError: true, text: "Todo not found" });
    const badDate = await call("todo_add", { title: "x", due_at: "next week" });
    expect(badDate.isError).toBe(true);
    expect(badDate.text).toContain("due_at");
    const badArgs = await call("todo_add", {});
    expect(badArgs.isError).toBe(true);
  });

  it("lists and marks captures", async () => {
    const capture = createCapture(ctx.db, { kind: "text", content: "Buy a desk" });
    expect((await call("capture_list", { status: "new" })).data.items).toMatchObject([{ id: capture.id }]);
    const marked = await call("capture_mark", { id: capture.id, status: "processed", note: "made a to-do" });
    expect(marked.data).toMatchObject({ status: "processed", note: "made a to-do" });
    expect((await call("capture_list", { status: "new" })).data.count).toBe(0);
  });

  it("lists and files library items", async () => {
    const item = queueUrl(ctx.db, "https://youtu.be/mcp", "youtube");
    expect((await call("library_list", { status: "queued" })).data.items).toMatchObject([{ id: item.id }]);
    const filed = await call("library_update", {
      id: item.id,
      department: "Business",
      category: "Advertising",
      topic: "Meta Ads",
      summary: "Two lines.",
      note_path: "/vault/30-library/sources/x.md",
      status: "done",
    });
    expect(filed.isError).toBe(false);
    expect(getLibraryItem(ctx.db, item.id)).toMatchObject({
      status: "done",
      note_path: "30-library/sources/x.md",
      department: "Business",
      error: "",
    });
    expect((await call("library_update", { id: item.id, status: "sideways" })).isError).toBe(true);
  });

  it("tells the time in the user's timezone", async () => {
    const { data } = await call("now");
    expect(data).toMatchObject({ timezone: "Asia/Karachi", utc_offset: "+05:00" });
    expect(Math.abs(Date.parse(data.utc) - Date.now())).toBeLessThan(60_000);
    expect(Date.parse(data.local)).toBe(Math.floor(Date.parse(data.utc) / 1000) * 1000);
  });
});
