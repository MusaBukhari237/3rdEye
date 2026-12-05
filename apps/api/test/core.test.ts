import { describe, expect, it } from "vitest";
import { API_TOKEN, MCP_TOKEN, testApp } from "./helpers.js";

const rpc = (method: string, params: unknown = {}) => JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
const headers = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" });

describe("skills over MCP", () => {
  it("offers every skill to another AI app and records what it changes", async () => {
    const { app, request } = testApp();
    const list = await (await app.request("/mcp", { method: "POST", headers: headers(MCP_TOKEN), body: rpc("tools/list") })).json() as any;
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual(expect.arrayContaining(["now", "todo_add", "memory_search"]));
    const added = await (await app.request("/mcp", {
      method: "POST", headers: headers(MCP_TOKEN), body: rpc("tools/call", { name: "todo_add", arguments: { title: "Pay rent" } }),
    })).json() as any;
    expect(JSON.parse(added.result.content[0].text)).toMatchObject({ title: "Pay rent", activity_id: expect.any(String) });
    expect((await request("GET", "/activity")).body[0]).toMatchObject({ actor: "mcp", title: 'Added "Pay rent"' });
  });

  it("limits a session token to its skills and its life", async () => {
    const { app, ctx } = testApp();
    const session = ctx.skills.session({ actor: "capture" }, ["now"]);
    const list = async () => app.request("/mcp", { method: "POST", headers: headers(session.token), body: rpc("tools/list") });
    expect((await (await list()).json() as any).result.tools).toHaveLength(1);
    session.end();
    expect((await list()).status).toBe(401);
  });

  it("refuses the app's own token", async () => {
    const { app } = testApp();
    expect((await app.request("/mcp", { method: "POST", headers: headers(API_TOKEN), body: rpc("tools/list") })).status).toBe(401);
  });
});

describe("files", () => {
  const upload = async (app: ReturnType<typeof testApp>["app"], name: string, type: string, data: string) => {
    const form = new FormData();
    form.set("file", new File([data], name, { type }));
    return app.request("/files", { method: "POST", headers: { authorization: `Bearer ${API_TOKEN}` }, body: form });
  };

  it("keeps uploads on disk and serves parts of them", async () => {
    const { app } = testApp();
    const ref = await (await upload(app, "../voice.webm", "audio/webm;codecs=opus", "0123456789")).json() as any;
    expect(ref).toMatchObject({ name: "voice.webm", mime: "audio/webm", size: 10 });
    const part = await app.request(ref.url, { headers: { authorization: `Bearer ${API_TOKEN}`, range: "bytes=2-4" } });
    expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 2-4/10", "234"]);
  });

  it("never serves a stored page as a page", async () => {
    const { app } = testApp();
    const ref = await (await upload(app, "x.html", "text/html", "<script>1</script>")).json() as any;
    const response = await app.request(ref.url, { headers: { authorization: `Bearer ${API_TOKEN}` } });
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(response.headers.get("content-disposition")).toMatch(/^attachment/);
  });

  it("refuses an empty file", async () => {
    const { app } = testApp();
    expect((await upload(app, "a.txt", "text/plain", "")).status).toBe(400);
  });
});
