import type { InstalledTool, ToolManifest, ToolSetting } from "@thirdeye/contract/tools";
import type { AppContext } from "../context.js";
import { badRequest, notFound } from "../errors.js";

export const TOOL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const KEY = /^[a-zA-Z0-9][\w.:-]{0,127}$/;
export type SettingsValues = Record<string, string | boolean | number>;
export interface ToolRow {
  id: string;
  manifest: string;
  enabled: number;
  source: InstalledTool["source"];
  repo: string;
  ref: string;
  path: string;
  needs_setup: number;
  problem: string;
  badge: number;
  status_line: string;
  settings: string;
  installed_at: string;
}

function validSetting(setting: ToolSetting, value: unknown): value is SettingsValues[string] {
  if (setting.type === "toggle") return typeof value === "boolean";
  if (setting.type === "number") return typeof value === "number" && Number.isFinite(value);
  if (typeof value !== "string" || value.length > 8192) return false;
  if (setting.type === "time") return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (setting.type === "choice") return setting.options?.some((option) => option.value === value) ?? false;
  return true;
}

export class ToolRecords {
  constructor(private readonly ctx: AppContext) {}

  list() {
    return this.ctx.db.prepare("SELECT * FROM tools ORDER BY installed_at, id").all() as ToolRow[];
  }

  get(id: string) {
    const row = this.ctx.db.prepare("SELECT * FROM tools WHERE id = ?").get(id) as ToolRow | undefined;
    if (!row) throw notFound("Tool");
    return row;
  }

  find(id: string) {
    return this.ctx.db.prepare("SELECT * FROM tools WHERE id = ?").get(id) as ToolRow | undefined;
  }

  manifest(row: ToolRow): ToolManifest { return JSON.parse(row.manifest) as ToolManifest; }

  settings(row: ToolRow): SettingsValues {
    const saved = JSON.parse(row.settings) as SettingsValues;
    const values: SettingsValues = Object.create(null);
    for (const setting of this.manifest(row).settings ?? []) {
      if (setting.type === "secret") continue;
      const value = Object.hasOwn(saved, setting.key) ? saved[setting.key] : setting.default;
      if (validSetting(setting, value)) values[setting.key] = value;
    }
    return values;
  }

  setSettings(row: ToolRow, patch: Record<string, unknown>) {
    const values = this.settings(row);
    const fields = new Map((this.manifest(row).settings ?? []).map((item) => [item.key, item]));
    let changed = false;
    this.ctx.db.transaction(() => {
      for (const [key, raw] of Object.entries(patch)) {
        const setting = fields.get(key);
        if (!setting || !validSetting(setting, raw)) throw badRequest(`Check the value for ${setting?.label ?? key}.`);
        if (setting.type === "secret") {
          const value = raw as string;
          const stored = this.dataGet(row.id, key, true);
          if ((stored ?? "") === value) continue;
          this.dataSet(row.id, key, value || null, true);
        } else {
          if (Object.is(values[key], raw)) continue;
          values[key] = raw;
        }
        changed = true;
      }
      if (changed) this.ctx.db.prepare("UPDATE tools SET settings = ? WHERE id = ?").run(JSON.stringify(values), row.id);
    })();
    return { values, changed };
  }

  dataGet(id: string, key: string, secret = false): unknown {
    const value = this.ctx.db.prepare("SELECT value FROM tool_data WHERE tool_id = ? AND secret = ? AND key = ?")
      .pluck().get(id, Number(secret), key) as string | undefined;
    if (value === undefined) return null;
    return secret ? this.ctx.secrets.open(value, `tool:${id}:${key}`) : JSON.parse(value);
  }

  dataSet(id: string, key: string, data: unknown, secret = false) {
    if (secret && data === null) return this.dataDelete(id, key, true);
    const raw = secret ? this.ctx.secrets.seal(data as string, `tool:${id}:${key}`) : JSON.stringify(data);
    if (typeof raw !== "string" || raw.length > 96_000) throw badRequest("That value is too large. Save it in smaller pieces.");
    this.ctx.db.transaction(() => {
      const existing = this.ctx.db.prepare("SELECT length(value) AS size FROM tool_data WHERE tool_id = ? AND key = ? AND secret = ?")
        .pluck().get(id, key, Number(secret)) as number | undefined;
      const { count, size } = this.ctx.db.prepare("SELECT count(*) AS count, coalesce(sum(length(value)), 0) AS size FROM tool_data WHERE tool_id = ?")
        .get(id) as { count: number; size: number };
      if ((existing === undefined && count >= 2048) || size - (existing ?? 0) + raw.length > 8 * 1024 * 1024) {
        throw badRequest("This tool's storage is full.");
      }
      this.ctx.db.prepare(`INSERT INTO tool_data (tool_id, key, value, secret) VALUES (?, ?, ?, ?)
        ON CONFLICT(tool_id, secret, key) DO UPDATE SET value = excluded.value`).run(id, key, raw, Number(secret));
    })();
  }

  dataDelete(id: string, key: string, secret = false) {
    this.ctx.db.prepare("DELETE FROM tool_data WHERE tool_id = ? AND secret = ? AND key = ?").run(id, Number(secret), key);
  }

  dataList(id: string, prefix: string) {
    return this.ctx.db.prepare("SELECT key FROM tool_data WHERE tool_id = ? AND secret = 0 AND substr(key, 1, ?) = ? ORDER BY key")
      .pluck().all(id, prefix.length, prefix) as string[];
  }
}
