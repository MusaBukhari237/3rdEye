import { createInterface } from "node:readline";

const sessions = new Map();
const cancelled = new Set();
const send = (frame) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n");
const update = (sessionId, update) => send({ method: "session/update", params: { sessionId, update } });
const info = { models: { currentModelId: "gpt-6-luna[low]", availableModels: [
  { modelId: "gpt-6-luna[low]", name: "Luna (low)" }, { modelId: "gpt-6-luna[high]", name: "Luna (high)" },
] } };
let count = 0;
let permission;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params, result } = JSON.parse(line);
  if (id === "approval" && !method) {
    if (!permission) continue;
    const { id: original, sessionId } = permission;
    permission = undefined;
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: result.outcome.optionId ?? "Declined" } });
    send({ id: original, result: { stopReason: "end_turn" } });
    continue;
  }
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } } });
  } else if (method === "session/new" || method === "session/load") {
    const sessionId = params.sessionId ?? "fake-" + (++count);
    sessions.set(sessionId, params);
    if (method === "session/load") update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Old reply" } });
    send({ id, result: { sessionId, ...info } });
  } else if (method === "session/set_mode" || method === "session/set_model") {
    send({ id, result: {} });
  } else if (method === "session/cancel") {
    cancelled.add(params.sessionId);
  } else if (method === "session/prompt") {
    const { sessionId } = params;
    const session = sessions.get(sessionId);
    const text = params.prompt[0].text;
    if (text === "wait") continue;
    if (text === "ask") {
      permission = { id, sessionId };
      send({ id: "approval", method: "session/request_permission", params: { sessionId,
        toolCall: { kind: "edit", title: "Write example.txt" }, options: [{ kind: "allow_once", name: "Allow once", optionId: "allow" }],
      } });
      continue;
    }
    if (text === "limit") {
      send({ id, error: { code: -32603, message: "Usage limit resets in 2 hours" } });
      continue;
    }
    const prefix = session.systemPrompt?.content?.[0]?.text;
    const tools = session.mcpServers.map((server) => server.name).join(",");
    const facts = [prefix, tools, params.prompt.some((item) => item.type === "image"), sessionId].join("|");
    update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: facts } });
    send({ id, result: { stopReason: cancelled.has(sessionId) ? "cancelled" : "end_turn" } });
  }
}
