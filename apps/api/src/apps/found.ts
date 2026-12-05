import { homedir } from "node:os";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { FoundApp } from "@thirdeye/contract/apps";
import type { Target } from "./connection.js";

const strings = z.record(z.string().max(128), z.string().max(8192));
export const targetSchema = z.union([
  z.object({ url: z.string().url().max(4096), headers: strings.optional() }),
  z.object({ command: z.string().min(1).max(1024), args: z.array(z.string().max(8192)).max(80).optional(), env: strings.optional() }),
]);

function codexServers(text: string): Record<string, unknown> {
  const servers: Record<string, Record<string, unknown>> = Object.create(null);
  let entry: Record<string, unknown> | undefined;
  let section = "";
  for (const line of text.split(/\r?\n/)) {
    const table = /^\s*\[mcp_servers\.([\w-]+)(?:\.(env|http_headers))?\]\s*(?:#.*)?$/.exec(line);
    if (table) {
      entry = servers[table[1]!] ??= Object.create(null);
      section = table[2] ?? "";
      continue;
    }
    if (/^\s*\[/.test(line)) { entry = undefined; continue; }
    const item = /^\s*([\w-]+)\s*=\s*(.+)$/.exec(line);
    if (!entry || !item) continue;
    try {
      const value = JSON.parse(item[2]!);
      if (section) {
        const field = section === "http_headers" ? "headers" : "env";
        const values = (entry[field] ??= Object.create(null)) as Record<string, unknown>;
        values[item[1]!] = value;
      } else if (["url", "command", "args"].includes(item[1]!)) entry[item[1]!] = value;
    } catch { /* Ignore unsupported TOML syntax. */ }
  }
  return servers;
}

function parse(text: string): Record<string, unknown> {
  if (/^\s*\[mcp_servers\./m.test(text)) return codexServers(text);
  try {
    const settings = JSON.parse(text);
    const entries = settings?.mcpServers ?? settings?.mcp?.servers ?? settings?.servers ?? settings?.mcp ?? settings;
    return entries && typeof entries === "object" && !Array.isArray(entries) ? entries : {};
  } catch {
    const value = text.trim();
    if (/^https?:\/\/\S+$/i.test(value)) return { "Custom app": { url: value } };
    if (!value || /[\r\n{}\[\]]/.test(value)) return {};
    const parts = [...value.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)].map((match) => match[1] ?? match[2] ?? match[3]);
    return parts.length ? { "Custom app": { command: parts[0], args: parts.slice(1) } } : {};
  }
}

export class FoundApps {
  private readonly entries = new Map<string, { found: FoundApp; target: Target }>();
  read(text: string, from = "Pasted settings") {
    const found: FoundApp[] = [];
    for (const [rawName, settings] of Object.entries(parse(text)).slice(0, 100)) {
      if (/3rd.?eye|thirdeye/i.test(rawName)) continue;
      const configured = settings && typeof settings === "object" ? settings as Record<string, unknown> : {};
      if (configured.enabled === false) continue;
      const candidate = Array.isArray(configured.command)
        ? { command: configured.command[0], args: configured.command.slice(1), env: configured.environment }
        : configured;
      const parsed = targetSchema.safeParse(candidate);
      if (!parsed.success) continue;
      const target = parsed.data;
      const id = randomUUID();
      let where = "Program on this computer";
      if ("url" in target) {
        const url = new URL(target.url);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) continue;
        where = url.origin;
      }
      const name = rawName.replace(/[\x00-\x1f]/g, "").slice(0, 120);
      const item: FoundApp = { id, name, from, where, kind: "url" in target ? "http" : "program", needs: [], added: false };
      this.entries.set(id, { found: item, target });
      found.push(item);
    }
    while (this.entries.size > 500) this.entries.delete(this.entries.keys().next().value!);
    return found;
  }
  take(id: string) { return this.entries.get(id); }
  local() {
    const home = homedir();
    const roaming = process.env.APPDATA ?? path.join(home, "Library", "Application Support");
    const files = [
      ["Claude Desktop", path.join(roaming, "Claude", "claude_desktop_config.json")],
      ["Claude Code", path.join(home, ".claude.json")],
      ["Codex", path.join(home, ".codex", "config.toml")],
      ["Cursor", path.join(home, ".cursor", "mcp.json")],
      ["Gemini CLI", path.join(home, ".gemini", "settings.json")],
      ["OpenCode", path.join(home, ".config", "opencode", "opencode.json")],
      ["VS Code", path.join(roaming, "Code", "User", "mcp.json")],
      ["Windsurf", path.join(home, ".codeium", "windsurf", "mcp_config.json")],
    ];
    return files.flatMap(([source, file]) => {
      try {
        if (statSync(file!).size > 512_000) return [];
        const content = readFileSync(file!, "utf8");
        if (source !== "Codex") JSON.parse(content);
        return this.read(content, source);
      } catch { return []; }
    });
  }
}
