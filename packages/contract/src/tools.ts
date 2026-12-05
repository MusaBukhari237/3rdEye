// Tools: add-ons with their own page, background work and agent skills. See docs/TOOLS.md.

/** What a tool may touch. The owner sees these, in plain words, before adding it. */
export const TOOL_PERMISSIONS = [
  "todos:read", "todos:write", "memory:read", "memory:write", "captures:read", "captures:write",
  "ai", "ai:media", "ai:image", "notify", "files", "chat", "network", "browser", "run", "apps", "ai-chats", "mail:read",
] as const;
export type ToolPermission = (typeof TOOL_PERMISSIONS)[number];

export interface ToolSetting {
  key: string;
  label: string;
  help?: string;
  type: "text" | "secret" | "toggle" | "choice" | "number" | "time";
  options?: { value: string; label: string }[];
  default?: string | number | boolean;
  /** Also show it on the app's Settings page, not only the tool's own. */
  main?: boolean;
}

/** tool.json at the root of a tool's folder. */
export interface ToolManifest {
  /** Lowercase letters, digits and dashes. Also the folder name. */
  id: string;
  name: string;
  version: string;
  /** Lowest 3rdEye version it works with. */
  app: string;
  /** Up to 70 characters: what you get. */
  tagline: string;
  /** Markdown for its page in the store. */
  about: string;
  author: string;
  repo?: string;
  license?: string;
  /** One of the app's icon names, or "icon.svg" in the tool's folder (24×24, currentColor strokes). */
  icon: string;
  /** Cover picture in the folder, 3:2 with the subject in the centre. */
  cover?: string;
  /** Backdrop colour of the cover, #rrggbb. */
  tint: string;
  category: "inbox" | "knowledge" | "work" | "life" | "system";
  /** Its page. Leave out for a tool that only works in the background. */
  page?: { entry: string; label: string };
  /** Cards it can put on Today. */
  widgets?: { id: string; title: string; entry: string; size: "small" | "wide" | "tall" | "big" }[];
  /** One line inside the title card at the top left, set with te.status(). */
  status?: boolean;
  /** Runs with each heartbeat: what it does, in plain words. */
  heartbeat?: { label: string };
  /** Background code. One bundled ES module. */
  server?: string;
  /** Guided set-up page, opened when it is added and from its settings. */
  setup?: { entry: string };
  settings?: ToolSetting[];
  /** Appear in search (Ctrl K), in shortcuts and, with dock: true, in the desktop dock. */
  commands?: { id: string; title: string; icon?: string; shortcut?: string; dock?: boolean }[];
  permissions: ToolPermission[];
  /** Won't run without these models. */
  needs?: ("chat" | "vision" | "voice" | "video" | "image")[];
  screenshots?: string[];
}

export interface InstalledTool {
  id: string;
  manifest: ToolManifest;
  enabled: boolean;
  source: "builtin" | "store" | "repo" | "folder" | "made";
  /** off, starting, running, or crashed with the reason in `problem`. */
  state: "off" | "starting" | "running" | "problem";
  /** Plain words plus what to do. Shown on its page and as a dot on its tab. */
  problem: string;
  /** The set-up page still has to be finished. */
  needs_setup: boolean;
  /** Number on its tab. 0 = none. */
  badge: number;
  /** One line for the title card. */
  status_line: string;
  /** Newer version in the store, or "". */
  update: string;
  installed_at: string;
}

/** What GET /tools/:id/frame returns: an address the sandboxed frame can load without a login. */
export interface ToolFrame {
  url: string;
  expires_at: string;
}

/** A tool in the store. */
export interface StoreTool {
  id: string;
  manifest: ToolManifest;
  cover_url: string;
  screenshots: string[];
  /** "owner/name" on GitHub, or "builtin". */
  repo: string;
  ref: string;
  installed: boolean;
  featured: boolean;
  updated: string;
}

/** In words for the owner, in 3rdEye and on the store. */
export const CATEGORY_WORDS: Record<ToolManifest["category"], string> = { inbox: "Inbox", knowledge: "Knowledge", work: "Work", life: "Life", system: "Behind the scenes" };

/** What a permission means to the person who gives it. `care` = worth a second look. */
export const PERMISSION_WORDS: Record<ToolPermission, { text: string; care?: boolean }> = {
  "todos:read": { text: "See your to-dos" },
  "todos:write": { text: "Add and change to-dos (you can undo it)" },
  "memory:read": { text: "Read your notes" },
  "memory:write": { text: "Add to your notes (you can undo it)" },
  "captures:read": { text: "See what you captured" },
  "captures:write": { text: "Add captures" },
  ai: { text: "Think with your AI" },
  "ai:media": { text: "Use your AI to see and listen" },
  "ai:image": { text: "Make pictures with your AI" },
  notify: { text: "Send you notifications" },
  files: { text: "Use files you give it" },
  chat: { text: "Start a chat for you" },
  network: { text: "Use the internet" },
  "ai-chats": { text: "Read your chats with other AI apps on this computer", care: true },
  apps: { text: "Use the apps you connected, like Composio", care: true },
  "mail:read": { text: "Search mail through the Mail tool", care: true },
  browser: { text: "Open a browser of its own", care: true },
  run: { text: "Start other programs on this computer", care: true },
};
