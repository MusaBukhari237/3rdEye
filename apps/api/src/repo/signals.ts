import type { Db } from "../db/index.js";

export interface Signal {
  key: string;
  at: string;
  title: string;
  detail: string;
  url?: string;
}

export function storeSignals(db: Db, source: "chats", inputs: Signal[]): number {
  const upsert = db.prepare(
    `INSERT INTO signals (source, key, at, title, detail, url) VALUES (@source, @key, @at, @title, @detail, @url)
     ON CONFLICT (source, key) DO UPDATE SET at = excluded.at, title = excluded.title, detail = excluded.detail, url = excluded.url
     WHERE excluded.at >= signals.at`,
  );
  const items = new Map<string, Signal>();
  for (const input of inputs) {
    const item = { ...input, at: new Date(input.at).toISOString(), url: input.url ?? "" };
    if ((items.get(item.key)?.at ?? "") <= item.at) items.set(item.key, item);
  }
  return db.transaction(() => {
    let stored = 0;
    for (const item of items.values()) stored += upsert.run({ ...item, source }).changes;
    return stored;
  })();
}

export function recentChats(db: Db, since: Date, now: Date): Signal[] {
  return db.prepare("SELECT key, at, title, detail, url FROM signals WHERE source = 'chats' AND at BETWEEN ? AND ? ORDER BY at DESC LIMIT 30")
    .all(since.toISOString(), now.toISOString()) as Signal[];
}
