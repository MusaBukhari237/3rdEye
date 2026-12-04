import type { MailAccount, MailAccountInput, MailMessage, MailMessageDetail } from "@thirdeye/contract";
import { ulid } from "ulid";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { HttpError, badRequest, notFound } from "../errors.js";
import type { SecretStore } from "../secrets.js";
import { MailImap, type MailFilter } from "./imap.js";
import { listMailSummaries, summarizeMail } from "./messages.js";

export const accountId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/, "Invalid mail account ID");
export const messageId = z.string().min(3).max(21).regex(/^\d+-\d+$/, "Invalid mail message ID");
const oneLine = (max: number) => z.string().trim().max(max).regex(/^[^\p{Cc}]*$/u, "Use a single line");
export const accountInput = z.strictObject({
  email: z.email().trim().max(254), password: z.string().min(1).max(1024).regex(/^[^\p{Cc}]*$/u, "Invalid password format"),
  label: oneLine(60).optional(), host: oneLine(253).min(1).optional(),
  port: z.number().int().min(1).max(65535).optional(), username: oneLine(254).min(1).optional(),
});
export const mailQuery = z.object({
  account: accountId.optional(),
  q: oneLine(200).optional(),
  since: z.union([z.iso.datetime({ offset: true }), z.iso.date()]).optional(),
  unread: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).default(25),
});

type AccountRow = MailAccount & { credential: string };
type ListFilter = MailFilter & { account?: string };
const MAX_ACCOUNTS = 8;
const binding = (id: string) => `mail:${id}`;
const publicAccount = ({ credential: _credential, ...account }: AccountRow): MailAccount => account;

export class MailService {
  private readonly imap: MailImap;
  constructor(private readonly db: Db, private readonly secrets: SecretStore, imap?: MailImap) {
    this.imap = imap ?? new MailImap();
  }

  accounts(): MailAccount[] {
    return this.rows().map(publicAccount);
  }

  async add(input: MailAccountInput, signal?: AbortSignal): Promise<MailAccount> {
    const connection = await this.imap.settings(input.email, input, signal);
    await this.imap.test(connection, input.password, signal);
    signal?.throwIfAborted();
    const save = this.db.transaction(() => {
      const previous = this.db.prepare("SELECT id FROM mail_accounts WHERE email = ? AND host = ? AND port = ? AND username = ?")
        .get(connection.email, connection.host, connection.port, connection.username) as { id: string } | undefined;
      if (!previous && this.rows().length >= MAX_ACCOUNTS) throw badRequest(`You can connect up to ${MAX_ACCOUNTS} inboxes`);
      const id = previous?.id ?? ulid();
      const row = {
        id, label: input.label || input.email, ...connection, credential: this.secrets.seal(input.password, binding(id)),
        status: "ok", error: "", last_checked: new Date().toISOString(),
      } as const;
      this.db.prepare(
        `INSERT INTO mail_accounts (id, label, email, host, port, username, credential, status, error, last_checked)
        VALUES (@id,@label,@email,@host,@port,@username,@credential,@status,@error,@last_checked)
        ON CONFLICT (id) DO UPDATE SET label=excluded.label, credential=excluded.credential, status='ok', error='', last_checked=excluded.last_checked`,
      ).run(row);
      return publicAccount(row);
    });
    return save.immediate();
  }

  remove(id: string): void {
    if (!this.db.prepare("DELETE FROM mail_accounts WHERE id = ?").run(id).changes) throw notFound("Mail account");
  }

  async list(filter: ListFilter, signal?: AbortSignal, requireAll = false): Promise<MailMessage[]> {
    const accounts = filter.account ? [this.row(filter.account)] : this.rows();
    const results = await Promise.allSettled(accounts.map((account) => this.check(account, async (password) => {
      const messages = await this.imap.list(account, password, filter, signal);
      return listMailSummaries(account.id, messages);
    }, signal)));
    signal?.throwIfAborted();
    const successes = results.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    const firstFailure = results.find((result) => result.status === "rejected");
    if (firstFailure && (requireAll || !successes.length)) throw firstFailure.reason;
    return successes.flat().sort((a, b) => b.at.localeCompare(a.at)).slice(0, filter.limit);
  }

  read(accountId: string, id: string, signal?: AbortSignal): Promise<MailMessageDetail> {
    const account = this.row(accountId);
    return this.check(account, async (password) => summarizeMail(accountId, await this.imap.read(account, password, id, signal)), signal);
  }

  private rows(): AccountRow[] {
    return this.db.prepare("SELECT * FROM mail_accounts ORDER BY id").all() as AccountRow[];
  }

  private row(id: string): AccountRow {
    const account = this.db.prepare("SELECT * FROM mail_accounts WHERE id = ?").get(id) as AccountRow | undefined;
    if (!account) throw notFound("Mail account");
    return account;
  }

  private async check<T>(account: AccountRow, work: (password: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const status = (error: string) => this.db.prepare(
      "UPDATE mail_accounts SET status = ?, error = ?, last_checked = ? WHERE id = ? AND credential = ?",
    ).run(error ? "error" : "ok", error, new Date().toISOString(), account.id, account.credential);
    try {
      let password: string;
      try {
        password = this.secrets.open(account.credential, binding(account.id));
      } catch {
        throw badRequest("Could not decrypt the mail password. Restore the original secrets key or reconnect the inbox.");
      }
      const result = await work(password);
      signal?.throwIfAborted();
      status("");
      return result;
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      const safe = error instanceof HttpError ? error : new HttpError(502, "The mail inbox could not be read.");
      if (safe.status !== 404) status(safe.message);
      throw safe;
    }
  }
}
