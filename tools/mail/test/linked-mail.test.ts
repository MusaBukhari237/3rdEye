import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext } from "@thirdeye/tool-sdk";
import { listLinked, mailboxAddress, mailWays, markLinked, normalizeMail, type LinkedMail } from "../src/apps.ts";

test("normalizes Gmail and Outlook without rendering active HTML", () => {
  const gmail = normalizeMail("mailbox", {
    messageId: "value=1", subject: "An example", from: "Sample <sender@example.test>",
    internalDate: "1775131200000", snippet: "A note", labelIds: ["UNREAD"],
  })!;
  assert.equal(gmail.mail.from.domain, "example.test");
  assert.equal(gmail.mail.unread, true);
  assert.equal(Buffer.from(gmail.mail.id.split(":").at(-1) ?? "", "base64url").toString(), "value=1");
  const outlook = normalizeMail("mailbox", {
    id: "value", subject: "Welcome", from: { emailAddress: { name: "Example", address: "sender@example.test" } },
    isRead: true, receivedDateTime: "2026-04-02T15:55:00Z", body: { contentType: "html", content: "<p>Hello</p><script>alert(1)</script>" },
  })!;
  assert.equal(outlook.mail.unread, false);
  assert.equal(outlook.mail.preview, "Hello");
  assert.doesNotMatch(outlook.mail.html, /script|alert/);
});

test("reads inbox results through Apps and only changes the unread label", async () => {
  const calls: Record<string, unknown>[] = [];
  const ctx = { apps: { use: async (_app: string, action: string, args: Record<string, unknown>) => {
    if (action === "COMPOSIO_GET_TOOL_SCHEMAS") return {};
    assert.equal(action, "COMPOSIO_MULTI_EXECUTE_TOOL");
    const payload = (args.tools as Record<string, unknown>[])[0]!;
    calls.push(payload);
    const data = payload.tool_slug === "GMAIL_FETCH_EMAILS" ? { messages: [{ messageId: "sample", subject: "Receipt", preview: "Example",
      messageTimestamp: "2026-04-02T10:00:00Z", labelIds: ["UNREAD"] }] } : {};
    return { structuredContent: { data: { results: [{ response: { successful: true, data } }] } } };
  } } } as unknown as ToolContext;
  const linked: LinkedMail = { way: { id: "app/gmail", app: "app", service: "gmail", toolkit: true,
    ready: true, name: "Gmail", through: "Work", account: "", logo: "gmail" } };
  const items = await listLinked(ctx, linked, "mailbox", { q: "receipt" });
  assert.equal(items[0]!.mail.subject, "Receipt");
  assert.equal(await markLinked(ctx, linked, "sample", true), true);
  assert.deepEqual(calls[1], { tool_slug: "GMAIL_ADD_LABEL_TO_EMAIL",
    arguments: { user_id: "me", message_id: "sample", add_label_ids: [], remove_label_ids: ["UNREAD"] } });
});

test("refreshes a partial Composio toolkit list and imports Gmail and Outlook", async () => {
  const gmail = { id: "gmail", name: "Gmail", connected: true, accounts: [
    { id: "gmail-work", label: "work@example.test" }, { id: "gmail-personal", label: "personal@example.test" },
  ] };
  const outlook = { id: "outlook", name: "Outlook", connected: true };
  const calls: string[] = [];
  const ctx = { apps: {
    list: async (refresh?: string) => [{ id: "app", type: "composio", name: "Work", status: "ready",
      inside: refresh === "app" ? [gmail, outlook] : [gmail] }],
    use: async (_app: string, action: string, args: Record<string, unknown>) => {
      if (action === "COMPOSIO_GET_TOOL_SCHEMAS") return {};
      const [tool] = args.tools as { tool_slug: string; arguments: Record<string, unknown>; account?: string }[];
      calls.push(tool!.tool_slug);
      if (tool!.tool_slug === "GMAIL_GET_PROFILE") {
        assert.equal(tool!.account, "gmail-personal");
        return { data: { emailAddress: "personal@example.test" } };
      }
      if (tool!.tool_slug === "OUTLOOK_GET_PROFILE") return { data: { user_principal_name: "outlook@example.test" } };
      assert.deepEqual(tool!.arguments, { mail_folder_id: "inbox", top: 15 });
      return { data: { value: [{ id: "message", subject: "Outlook inbox", isRead: true }] } };
    },
  } } as unknown as ToolContext;
  const ways = await mailWays(ctx);
  assert.deepEqual(ways.map(({ way }) => [way.id, way.ready]), [
    ["app/gmail/gmail-work", true], ["app/gmail/gmail-personal", true], ["app/outlook", true],
  ]);
  assert.equal(await mailboxAddress(ctx, ways[1]!), "personal@example.test");
  assert.equal(await mailboxAddress(ctx, ways[2]!), "outlook@example.test");
  assert.equal((await listLinked(ctx, ways[2]!, "mailbox", {}))[0]?.mail.subject, "Outlook inbox");
  assert.deepEqual(calls, ["GMAIL_GET_PROFILE", "OUTLOOK_GET_PROFILE", "OUTLOOK_LIST_MAIL_FOLDER_MESSAGES"]);
});
