// Apps: Composio accounts and any other MCP server the owner connects, for every agent and tool to use. See docs/V3.md, "Apps".

/** An app that can be added with one click. */
export interface AppType {
  /** "composio", "notion", "github"… */
  id: string;
  name: string;
  /** One plain line: what your AI can do with it. */
  blurb: string;
  /** Name for the logo. */
  logo: string;
  color: string;
  /** browser: sign in on their page. key: paste a key. none: just works. program: a program on this computer. */
  sign_in: "browser" | "key" | "none" | "program";
  /** For "key": where to get it, and how in short steps. */
  key_url: string;
  key_steps: string[];
  /** Several accounts side by side make sense. */
  multiple: boolean;
  /** Shown big at the top. */
  featured: boolean;
}

export interface AppLink {
  id: string;
  /** AppType.id, or "custom". */
  type: string;
  name: string;
  logo: string;
  on: boolean;
  status: "connecting" | "ready" | "signed_out" | "error" | "off";
  /** Who it is signed in as, when it tells us. */
  account: string;
  /** Plain words for what is wrong and what to do. */
  problem: string;
  /** Address or command, for the details. Never a key. */
  where: string;
  kind: "http" | "program";
  actions: number;
  /** What happens before it changes something there. Reading never asks. Chats with full access don't ask at all. */
  ask: "changes" | "always" | "never";
  /** Composio only: the apps connected inside it. */
  inside: { id: string; name: string; logo: string; connected: boolean; account?: string;
    accounts?: { id: string; label: string }[] }[];
  used_at: string;
}

/** One thing an app can do. */
export interface AppAction { name: string; title: string; about: string; changes: boolean; on: boolean }

export type AppInput =
  | { type: string; name?: string; key?: string }
  | { type: "custom"; name: string; url: string; headers?: Record<string, string> }
  | { type: "custom"; name: string; command: string; args?: string[]; env?: Record<string, string> };

/** Found in another AI app on this computer, or in pasted settings. Keys stay where they are until it is added. */
export interface FoundApp { id: string; name: string; from: string; where: string; kind: "http" | "program"; needs: string[]; added: boolean }

/** Starting a sign-in: open `url`. The link turns "ready" by itself afterwards (live event "changed", what "apps"). */
export interface AppSignIn { link: AppLink; url: string }

export interface AppsState { links: AppLink[]; types: AppType[] }
