// AI accounts, models and the chat harness. See docs/V3.md, "Agents".

/** How a kind of account works: a command-line agent on this machine, an API key, or an address. */
export type ConnectionStyle = "cli" | "key" | "url";

export type ConnectionKind =
  | "claude" | "codex" | "antigravity" | "grok" | "opencode" // agents driven over the Agent Client Protocol
  | "anthropic" | "openai" | "openrouter" | "gemini" // API keys
  | "ollama" | "custom"; // an address

/** Something that can be connected. Listed even when nothing is installed. */
export interface ConnectionType {
  kind: ConnectionKind;
  style: ConnectionStyle;
  /** "Claude", "Codex", "Antigravity"… */
  name: string;
  maker: string;
  /** One plain line: what you need for it. "Uses your Claude plan." */
  blurb: string;
  /** For style "cli": the program was found, with its version. */
  installed: boolean;
  version: string;
  /** Shown first on an empty screen. */
  recommended: boolean;
  /** More than one account of this kind can be added. */
  multiple: boolean;
  /** Where to get a key or read more. */
  url: string;
}

/** One account. Several may share a kind; each "cli" one has its own home folder. */
export interface Connection {
  /** Starts every model id: "codex", "codex-work". */
  id: string;
  kind: ConnectionKind;
  /** What the owner calls it. */
  label: string;
  enabled: boolean;
  status: "checking" | "ready" | "signed_out" | "not_installed" | "error";
  /** Account name, plan or address, when the provider tells us. */
  account: string;
  /** Plain words for what is wrong, when status is "error". */
  detail: string;
  base_url: string;
  models: number;
  /** ISO 8601. The account can try again at this time. */
  retry_at?: string;
}

export interface ModelCaps {
  image: boolean;
  audio: boolean;
  video: boolean;
  /** Can make pictures. */
  draws: boolean;
  /** Can act: files, commands, web, 3rdEye itself. */
  acts: boolean;
}

export interface Model {
  /** "<connection id>/<model>": "codex/gpt-6.2-sol". Model ids may contain more slashes. */
  id: string;
  name: string;
  connection_id: string;
  kind: ConnectionKind;
  blurb: string;
  /** [] when effort can't be chosen. */
  efforts: string[];
  default_effort: string;
  caps: ModelCaps;
  free: boolean;
  starred: boolean;
}

/** The jobs a model can be picked for. */
export const MODEL_ROLES = ["chat", "page", "work", "quick", "vision", "voice", "video", "image", "fallback"] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

export interface RoleModel {
  /** What the owner picked: "" = automatic, "off", or a model id. */
  choice: string;
  effort: string;
  /** What runs now. null = nothing suitable is connected, or it is off. */
  model: string | null;
  /** "Best one connected", "Your pick isn't connected, using this instead"… */
  why: string;
}

/** What works right now. The UI hides or explains what doesn't. */
export interface Features {
  chat: boolean;
  vision: boolean;
  voice: boolean;
  video: boolean;
  image: boolean;
}

export interface AgentsState {
  types: ConnectionType[];
  connections: Connection[];
  models: Model[];
  roles: Record<ModelRole, RoleModel>;
  features: Features;
}

/** A long step with live output: installing a program, signing in, adding a tool. */
export interface Job {
  id: string;
  kind: "install" | "signin" | "tool" | "import" | "remote";
  title: string;
  status: "running" | "waiting" | "done" | "failed" | "stopped";
  /** The last lines of output, oldest first. Never holds credentials. */
  lines: string[];
  /** Page to open to sign in, and the code to type there. */
  url: string;
  code: string;
  /** Set when the step waits for the owner to type something: the field's label. Send it to POST /jobs/:id/input. */
  asks: string;
  error: string;
  /** What it made: a connection id or tool id. */
  ref: string;
}

// Other AI apps that can use 3rdEye over MCP

export interface McpTarget {
  id: "claude-code" | "codex" | "claude-desktop" | "cursor" | "opencode" | "hermes" | "antigravity" | "gemini-cli";
  name: string;
  /** Found on the machine 3rdEye runs on. */
  found: boolean;
  connected: boolean;
  /** The file or command that gets changed. */
  where: string;
}

export interface McpInfo {
  url: string;
  /** Secret. Shown only when the owner asks. */
  token: string;
  targets: McpTarget[];
  /** Ready-to-paste commands with the address and token filled in. */
  commands: { name: string; text: string }[];
}

// Reaching this 3rdEye from a phone

export interface Remote {
  status: "off" | "starting" | "on" | "failed";
  url: string;
  error: string;
  qr_text?: string;
  lan?: Pick<Remote, "status" | "url" | "error" | "qr_text">;
  /** False on a server that already has a public address. */
  needed: boolean;
}
