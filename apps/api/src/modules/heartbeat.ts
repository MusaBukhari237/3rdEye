import type { Todo } from "@thirdeye/contract";
import type { HeartbeatState } from "@thirdeye/contract/live";
import { Hono } from "hono";
import { z } from "zod";
import type { AppContext, Module } from "../context.js";
import { HttpError } from "../errors.js";
import { heartbeatSchedule } from "../heartbeat/schedule.js";
import { HeartbeatRunner } from "../heartbeat/service.js";
import { readBody, validate } from "../http/util.js";
import { getSettings } from "../repo/settings.js";
import { getTodo } from "../repo/todos.js";
import { defineSkill } from "./memory.js";

const id = z.string().min(1).max(128);
const start = z.object({ parts: z.array(id).max(60).optional() });
const state = z.enum(["kept", "dismissed", "todo"]);
const query = z.object({ before: id.optional(), limit: z.coerce.number().int().min(1).max(50).optional() });

export function createHeartbeatModule(ctx: AppContext, onTodo?: (todo: Todo) => void): Module {
  const runner = new HeartbeatRunner(ctx, onTodo);
  const { store } = runner;
  ctx.heartbeat = runner;
  const routes = new Hono();
  const status = (): HeartbeatState => ({
    next_run: heartbeatSchedule(getSettings(ctx.db), new Date()).next, runs: store.runs(undefined, 20, true),
  });
  const run = (parts?: string[]) => {
    const result = runner.run(parts);
    if (!result) throw new HttpError(409, "A heartbeat is already running");
    return result;
  };
  routes.get("/heartbeat", (c) => c.json(status()));
  routes.get("/heartbeat/parts", (c) => c.json(runner.parts()));
  routes.get("/heartbeat/runs", (c) => {
    const { before, limit } = validate(query, c.req.query());
    return c.json(store.runs(before, limit));
  });
  routes.get("/heartbeat/runs/:id", (c) => c.json(store.details(c.req.param("id"))));
  routes.post("/heartbeat/run", async (c) => {
    const { parts } = await c.req.raw.clone().text() ? await readBody(c, start) : {};
    return c.json(run(parts), 202);
  });
  routes.post("/heartbeat/stop", (c) => c.json(runner.cancel()));
  routes.patch("/heartbeat/findings/:id", async (c) => {
    const { state: next } = await readBody(c, z.object({ state }));
    return c.json(runner.changeFinding(c.req.param("id"), next, "me"));
  });
  routes.post("/heartbeat/findings/:id/todo", (c) => {
    const finding = runner.changeFinding(c.req.param("id"), "todo", "me");
    return c.json({ ...getTodo(ctx.db, finding.todo_id!), activity_id: finding.todo_activity_id,
      finding_activity_id: finding.activity_id }, 201);
  });
  return {
    routes, start: () => runner.start(), stop: () => runner.stop(),
    skills: [
      defineSkill({ name: "heartbeat_run", about: "Start a heartbeat with all parts, or choose which parts to check.",
        input: start.shape, writes: true, run: ({ parts }) => run(parts) }),
      defineSkill({ name: "heartbeat_status", about: "See recent heartbeats and the next time, or read one run with its steps.",
        input: { id: id.optional() }, writes: false, run: ({ id }) => id ? store.details(id) : { ...status(), parts: runner.parts() } }),
      defineSkill({ name: "heartbeat_finding", about: "Keep or dismiss a finding, or make it into a to-do.",
        input: { id, state }, writes: true, run: ({ id, state }, who) => runner.changeFinding(id, state, who.actor) }),
    ],
  };
}
