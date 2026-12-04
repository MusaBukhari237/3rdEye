import type { AgentName } from "@thirdeye/contract";
import type { Db } from "../db/index.js";

export function addChatSession(db: Db, sessionId: string, agent: AgentName): void {
  db.prepare("INSERT OR REPLACE INTO chat_sessions (session_id, agent, created_at) VALUES (?, ?, ?)").run(
    sessionId,
    agent,
    new Date().toISOString(),
  );
}

export function chatSessionAgent(db: Db, sessionId: string): AgentName | undefined {
  const row = db.prepare("SELECT agent FROM chat_sessions WHERE session_id = ?").get(sessionId) as
    | { agent: AgentName }
    | undefined;
  return row?.agent;
}

export function chatSessionAgents(db: Db): Map<string, AgentName> {
  const rows = db.prepare("SELECT session_id, agent FROM chat_sessions").all() as {
    session_id: string;
    agent: AgentName;
  }[];
  return new Map(rows.map((row) => [row.session_id, row.agent]));
}

export function removeChatSession(db: Db, sessionId: string): void {
  db.prepare("DELETE FROM chat_sessions WHERE session_id = ?").run(sessionId);
}
