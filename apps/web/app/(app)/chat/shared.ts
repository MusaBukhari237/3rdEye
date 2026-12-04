import type { AgentName, CoverArt } from "@thirdeye/contract";

export const AGENTS: { id: AgentName; name: string; hint: string; art: CoverArt }[] = [
  { id: "brain", name: "Brain", hint: "Thoughts and to-dos", art: "idea" },
  { id: "library", name: "Library", hint: "What you saved", art: "reading" },
  { id: "hq", name: "HQ", hint: "Bigger jobs", art: "launch" },
];

export const AGENT_NAMES: Record<AgentName, string> = { brain: "Brain", library: "Library", hq: "HQ" };

export const messagesKey = (sessionId: string) => `/chat/sessions/${encodeURIComponent(sessionId)}/messages`;
