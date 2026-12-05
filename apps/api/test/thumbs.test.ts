import { expect, it, vi } from "vitest";
import { FakeAgents, testApp } from "./helpers.js";

it("batches saved to-dos and keeps the legacy cover in step", async () => {
  const { request, modules, agents, ctx } = testApp();
  const module = modules.find((module) => module.routes?.routes.some((route) => route.path === "/todos/:id/picture"))!;
  await module.start?.();
  agents.answer = ({ prompt }) => JSON.stringify({ items: JSON.parse(String(prompt)).map(({ id }: { id: string }) => ({
    id, thumb: { kind: "logos", from: "A", to: "B" }, picture: null,
  })) });
  const first = await request("POST", "/todos", { title: "Move a memo from A to B" });
  const second = await request("POST", "/todos", { title: "Move another memo from A to B" });
  expect(first.body.thumb).toBeNull();
  expect(second.body.thumb).toBeNull();
  expect(agents.runs).toEqual([]);
  await vi.waitFor(async () => expect((await request("GET", "/todos")).body).toEqual([
    expect.objectContaining({ thumb: { kind: "logos", from: "A", to: "B" }, cover: "art:launch" }),
    expect.objectContaining({ thumb: { kind: "logos", from: "A", to: "B" }, cover: "art:launch" }),
  ]));
  expect(agents.runs).toEqual([expect.objectContaining({ role: "quick", can: "none" })]);
  expect(ctx.skills.list().find((skill) => skill.name === "todo_add")).toBeDefined();
});

it("requires approval for a suggested picture and shares it with the next occurrence", async () => {
  const agents = new FakeAgents();
  const { ctx, request, modules } = testApp({ agents });
  const module = modules.find((module) => module.routes?.routes.some((route) => route.path === "/todos/:id/picture"))!;
  await module.start?.();
  const picture = await ctx.files.save({ data: Buffer.from("fixture"), mime: "image/png", name: "fixture.png" });
  agents.draw = vi.fn(async () => picture);
  agents.answer = ({ prompt }) => JSON.stringify({ items: [
    { id: JSON.parse(String(prompt))[0].id, thumb: { kind: "art", name: "plant" }, picture: "Small ceramic planter" },
  ] });
  const { body: todo } = await request("POST", "/todos", { title: "Water the planter", repeat: "weekly:mon" });
  const route = `/todos/${todo.id}/picture`;
  await vi.waitFor(async () => expect((await request("GET", route)).body.suggestion).toBe("Small ceramic planter"));
  expect(agents.draw).not.toHaveBeenCalled();
  expect((await request("POST", route)).body).toMatchObject({ thumb: { kind: "image", made: true, url: picture.url }, cover: picture.url });
  expect(agents.draw).toHaveBeenCalledWith(expect.objectContaining({ size: "3:2", prompt: expect.stringContaining("45%") }), expect.anything());
  await request("PATCH", `/todos/${todo.id}`, { status: "done" });
  expect((await request("GET", "/todos")).body).toEqual([expect.objectContaining({ cover: picture.url })]);
});

it("keeps a chosen picture if the agent answers after the owner picks one", async () => {
  const { request, modules, agents } = testApp();
  const module = modules.find((module) => module.routes?.routes.some((route) => route.path === "/todos/:id/picture"))!;
  await module.start?.();
  let resolve!: (reply: string) => void;
  agents.answer = () => new Promise((done) => { resolve = done; });
  const { body: todo } = await request("POST", "/todos", { title: "Make a short note" });
  await vi.waitFor(() => expect(resolve).toBeTypeOf("function"));
  await request("PATCH", `/todos/${todo.id}`, { thumb: { kind: "art", name: "design" } });
  resolve(JSON.stringify({ items: [{ id: todo.id, thumb: { kind: "art", name: "writing" }, picture: null }] }));
  await module.stop?.();
  expect((await request("GET", "/todos")).body).toEqual([
    expect.objectContaining({ thumb: { kind: "art", name: "design" }, cover: "art:design" }),
  ]);
});

it("makes at most one picture at a time", async () => {
  const agents = new FakeAgents();
  const { ctx, request } = testApp({ agents });
  const picture = await ctx.files.save({ data: Buffer.from("fixture"), mime: "image/png", name: "fixture.png" });
  let release!: (file: typeof picture) => void;
  const draw = vi.fn().mockImplementationOnce(() => new Promise((done) => { release = done; })).mockResolvedValue(picture);
  agents.draw = draw;
  const first = await request("POST", "/todos", { title: "Read the first meter" });
  const second = await request("POST", "/todos", { title: "Read the second meter" });
  const one = request("POST", `/todos/${first.body.id}/picture`);
  const two = request("POST", `/todos/${second.body.id}/picture`);
  await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
  release(picture);
  expect((await one).status).toBe(200);
  expect((await two).status).toBe(200);
  expect(draw).toHaveBeenCalledTimes(2);
});

it("skips a queued picture if the owner picked one while waiting", async () => {
  const agents = new FakeAgents();
  const { ctx, request } = testApp({ agents });
  const file = await ctx.files.save({ data: Buffer.from("fixture"), mime: "image/png", name: "fixture.png" });
  let release!: (image: typeof file) => void;
  const draw = vi.fn(() => new Promise<typeof file>((done) => { release = done; }));
  agents.draw = draw;
  const { body: first } = await request("POST", "/todos", { title: "Read the first meter" });
  const { body: second } = await request("POST", "/todos", { title: "Read the second meter" });
  const one = request("POST", `/todos/${first.id}/picture`);
  const two = request("POST", `/todos/${second.id}/picture`);
  await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
  await request("PATCH", `/todos/${second.id}`, { thumb: { kind: "art", name: "writing" } });
  release(file);
  expect((await one).status).toBe(200);
  expect((await two).status).toBe(409);
  expect(draw).toHaveBeenCalledOnce();
});
