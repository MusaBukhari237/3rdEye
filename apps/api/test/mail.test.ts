import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { ImapFlow, type ImapFlowOptions } from "imapflow";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { silentLogger } from "../src/log.js";
import { MailImap, MAX_MAIL_SOURCE } from "../src/mail/imap.js";
import { MailService } from "../src/mail/service.js";
import { SecretStore } from "../src/secrets.js";
import { testConfig, testContext } from "./helpers.js";

const fixturePassword = "fixture-mail-password";
const source = Buffer.from([
  "From: Sender <sender@example.test>",
  "Subject: A follow-up",
  "MIME-Version: 1.0",
  "Content-Type: text/html; charset=utf-8",
  "",
  "<p>Please follow up.</p><img src='http://127.0.0.1:10/tracker'>",
  "<script>HIDDEN_SCRIPT</script><blockquote>QUOTED_REPLY</blockquote>",
  `<p>${"body ".repeat(1500)}END_OF_FULL_BODY</p>`,
].join("\r\n"));

let dir: string;
let ctx: ReturnType<typeof testContext>;
let sockets: Set<Socket>;
let commands: string[];
let options: ImapFlowOptions[];
let server: ReturnType<typeof createServer>;
let port: number;
let secrets: SecretStore;
let mail: MailService;

beforeEach(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "thirdeye-mail-"));
  ctx = testContext(testConfig({ dataDir: dir, vaultDir: path.join(dir, "vault") }));
  sockets = new Set();
  commands = [];
  options = [];
  server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    socket.write("* OK [CAPABILITY IMAP4rev1] Test inbox\r\n");
    let pending = "";
    socket.on("data", (chunk: Buffer) => {
      pending += chunk.toString();
      for (let newline = pending.indexOf("\r\n"); newline >= 0; newline = pending.indexOf("\r\n")) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 2);
        const [, tag, command = ""] = /^([^ ]+) (.*)$/.exec(line) ?? [];
        const date = 'INTERNALDATE "04-Dec-2026 04:00:00 +0000"';
        commands.push(command.split(" ")[0] === "LOGIN" ? "LOGIN" : command);
        if (command.startsWith("LOGIN ") && !command.includes(fixturePassword)) {
          socket.write(`${tag} NO [AUTHENTICATIONFAILED] Refused; echoing ${fixturePassword}\r\n`);
          continue;
        }
        if (command === "CAPABILITY") socket.write("* CAPABILITY IMAP4rev1\r\n");
        if (command.startsWith("LIST ")) socket.write('* LIST (\\HasNoChildren) "/" "INBOX"\r\n');
        if (command.startsWith("EXAMINE ")) {
          socket.write("* 1 EXISTS\r\n* OK [UIDVALIDITY 5] Valid\r\n* OK [UIDNEXT 8] Next\r\n");
        }
        if (command.startsWith("UID SEARCH ")) socket.write("* SEARCH 7\r\n");
        if (command.includes("FETCH ")) {
          if (command.includes("BODY.PEEK")) {
            const envelope = 'ENVELOPE ("Fri, 4 Dec 2026 04:00:00 +0000" "A follow-up" (("Sender" NIL "sender" "example.test")) NIL NIL NIL NIL NIL NIL "<m@example.test>")';
            socket.write(`* 1 FETCH (UID 7 ${date} FLAGS () ${envelope} BODY[]<0> {${source.length}}\r\n`);
            socket.write(source);
            socket.write(")\r\n");
          } else socket.write(`* 1 FETCH (UID 7 ${date})\r\n`);
        }
        socket.write(`${tag} OK ${command.startsWith("EXAMINE ") ? "[READ-ONLY] " : ""}Success\r\n`);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("Test server did not bind");
  port = bound.port;
  secrets = new SecretStore(dir);
  const imap = new MailImap({
    addresses: async (host) => host === "private.example.test" ? ["8.8.8.8", "10.1.2.3"] : ["8.8.8.8"],
    mx: async () => [],
    createClient: (input) => {
      options.push(input);
      return new ImapFlow({
        ...input,
        transport: { connect: (_destination, onConnect) => createConnection({ host: "127.0.0.1", port }, onConnect) },
      });
    },
  });
  mail = new MailService(ctx.db, secrets, imap);
});

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  ctx.db.close();
  rmSync(dir, { recursive: true, force: true });
});

const accountInput = { email: "inbox@example.test", password: fixturePassword, host: "mail.example.test" };

it("checks login, encrypts the password, and exposes only bounded plain text via real IMAP requests", async () => {
  const account = await mail.add({ ...accountInput, port });
  expect(account).toMatchObject({ host: "mail.example.test", status: "ok", label: "inbox@example.test", port });
  expect(options[0]).toMatchObject({ host: "8.8.8.8", servername: "mail.example.test", secure: true, logger: false,
    tls: { rejectUnauthorized: true }, maxLiteralSize: MAX_MAIL_SOURCE });
  expect(JSON.stringify(mail.accounts())).not.toContain(fixturePassword);
  const { credential } = ctx.db.prepare("SELECT credential FROM mail_accounts").get() as { credential: string };
  expect(credential).not.toContain(fixturePassword);
  expect(new SecretStore(dir).open(credential, `mail:${account.id}`)).toBe(fixturePassword);
  const [message] = await mail.list({ account: account.id, q: "Please", unread: true, limit: 10, since: "2026-12-01" });
  expect(message).toMatchObject({ id: "5-7", subject: "A follow-up", unread: true, snippet: expect.stringContaining("Please follow up.") });
  expect(message).not.toHaveProperty("text");
  const detail = await mail.read(account.id, message!.id);
  expect(detail.text).toHaveLength(4000);
  expect(detail.text).not.toMatch(/QUOTED_REPLY|HIDDEN_SCRIPT|END_OF_FULL_BODY|127\.0\.0\.1/);
  expect(commands.some((cmd) => cmd.startsWith("EXAMINE "))).toBe(true);
  expect(commands.some((cmd) => cmd.includes(`BODY.PEEK[]<0.${MAX_MAIL_SOURCE}>`))).toBe(true);
  expect(commands.some((cmd) => /^(?:SELECT|CLOSE|STORE|APPEND|EXPUNGE)|^UID (?:STORE|COPY|MOVE)/.test(cmd))).toBe(false);
  await expect(mail.read(account.id, "4-7")).rejects.toThrow("Mail message not found");
  await expect(mail.read(account.id, "5-1:*")).rejects.toThrow("Invalid mail message ID");
});

it("rejects bad credentials and protects against private hosts and malformed host overrides", async () => {
  await expect(mail.add({ email: "inbox@gmail.com", password: "wrong" })).rejects.toThrow(/Gmail.*app password/);
  await expect(mail.add({ email: "inbox@outlook.com", password: "wrong" })).rejects.toThrow(/OAuth.*Forward/);
  await expect(mail.add({ ...accountInput, host: "private.example.test" })).rejects.toThrow("public addresses");
  await expect(mail.add({ ...accountInput, host: "::ffff:127.0.0.1" })).rejects.toThrow("public addresses");
  await expect(mail.add({ ...accountInput, host: "mail.example.test@127.0.0.1" })).rejects.toThrow("without a URL");
  expect(mail.accounts()).toEqual([]);
  expect(options).toHaveLength(1);
});

it("detects generic MX hosting, Office 365, Yahoo, and iCloud with caller overrides", async () => {
  const imap = new MailImap({
    addresses: async () => { throw Object.assign(new Error("NXDOMAIN"), { code: "ENOTFOUND" }); },
    mx: async (name) => [{ exchange: name === "work.example" ? "work.mail.protection.outlook.com." : "mail.hosting.example.", priority: 10 }],
    createClient: () => { throw new Error("No connection expected"); },
  });
  expect(await imap.settings("inbox@hosted.example", {})).toMatchObject({ host: "mail.hosting.example", port: 993, username: "inbox@hosted.example" });
  expect(await imap.settings("inbox@work.example", {})).toMatchObject({ host: "outlook.office365.com" });
  expect(await imap.settings("inbox@yahoo.com", {})).toMatchObject({ host: "imap.mail.yahoo.com" });
  expect(await imap.settings("inbox@icloud.com", {})).toMatchObject({ host: "imap.mail.me.com", username: "inbox" });
  expect(await imap.settings("inbox@icloud.com", { host: "manual.example", port: 1993, username: "override" }))
    .toMatchObject({ host: "manual.example", port: 1993, username: "override" });
});

it("rejects a wrong secrets key without a mail connection and preserves the original credential", async () => {
  const account = await mail.add(accountInput);
  expect(readFileSync(path.join(dir, "secrets.key"), "utf8")).toMatch(/^[a-f0-9]{64}$/);
  const wrong = new MailService(ctx.db, new SecretStore(dir, "01".repeat(32)));
  await expect(wrong.list({ limit: 1 })).rejects.toThrow(/Restore the original secrets key/);
  expect(wrong.accounts()[0]).toMatchObject({ id: account.id, status: "error" });
  expect(options).toHaveLength(1);
  await expect(mail.list({ limit: 1 })).resolves.toHaveLength(1);
  expect(mail.accounts()[0]).toMatchObject({ status: "ok" });
});

it("protects mail HTTP routes, returns no-store summaries, and deletes only its local account", async () => {
  const app = createApp({ ...ctx, logger: silentLogger, onLibraryQueued: () => {}, mail });
  const headers = { Authorization: `Bearer ${ctx.config.apiToken}`, "Content-Type": "application/json" };
  expect((await app.request("/mail/accounts")).status).toBe(401);
  const rejected = await app.request("/mail/accounts", { method: "POST", headers, body: JSON.stringify({ ...accountInput, password: "wrong" }) });
  expect(rejected.status).toBe(400);
  expect(await rejected.text()).not.toContain(fixturePassword);
  const added = await app.request("/mail/accounts", { method: "POST", headers, body: JSON.stringify(accountInput) });
  expect(added.headers.get("Cache-Control")).toBe("no-store");
  const { id } = await added.json() as { id: string };
  const result = await app.request(`/mail/messages?account=${id}&limit=1`, { headers });
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject([{ account_id: id, id: "5-7" }]);
  expect((await app.request(`/mail/messages/${id}/5-1%3A*`, { headers })).status).toBe(400);
  const deleted = await app.request(`/mail/accounts/${id}`, { method: "DELETE", headers });
  expect(deleted.status).toBe(200);
  expect(mail.accounts()).toEqual([]);
});
