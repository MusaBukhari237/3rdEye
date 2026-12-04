import { Hono } from "hono";
import { accountId, accountInput, mailQuery, messageId, type MailService } from "../mail/service.js";
import { readBody, validate } from "./util.js";

export function mailRoutes(mail: MailService): Hono {
  const app = new Hono();
  app.use("*", async (c, next) => {
    if (c.req.path.startsWith("/mail/")) c.header("Cache-Control", "no-store");
    await next();
  });
  app.get("/mail/accounts", (c) => c.json(mail.accounts()));
  app.post("/mail/accounts", async (c) => c.json(await mail.add(await readBody(c, accountInput), c.req.raw.signal)));
  app.delete("/mail/accounts/:id", (c) => {
    mail.remove(validate(accountId, c.req.param("id")));
    return c.json({ ok: true });
  });
  app.get("/mail/messages", async (c) => {
    const { limit, unread, ...query } = c.req.query();
    const filter = validate(mailQuery, {
      ...query, limit: limit === undefined ? undefined : Number(limit),
      unread: unread === undefined ? undefined : unread === "true" || unread === "false" ? unread === "true" : unread,
    });
    return c.json(await mail.list(filter, c.req.raw.signal));
  });
  app.get("/mail/messages/:account/:id", async (c) => c.json(await mail.read(
    validate(accountId, c.req.param("account")), validate(messageId, c.req.param("id")), c.req.raw.signal,
  )));
  return app;
}
