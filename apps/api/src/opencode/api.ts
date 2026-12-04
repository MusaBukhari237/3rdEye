/**
 * The part of the OpenCode server this API uses, as plain types. Everything else talks to OpenCode
 * through this interface, so tests can replace the server with a fake.
 */
import type {
  FilePartInput,
  Message,
  Part,
  PermissionRuleset,
  ProviderAuthAuthorization,
  ProviderAuthMethod,
  Session,
  SessionStatus,
  TextPartInput,
} from "@opencode-ai/sdk/v2/types";
import type { AgentRuntime, ProviderKeyInput } from "@thirdeye/contract";

export type { Message, Part, PermissionRuleset, ProviderAuthAuthorization, ProviderAuthMethod, Session, SessionStatus };
export type PromptPartInput = TextPartInput | FilePartInput;

export interface ModelRef {
  providerID: string;
  modelID: string;
}

export interface PromptInput {
  agent: string;
  model: ModelRef;
  parts: PromptPartInput[];
  variant?: "low" | "medium" | "high";
  system?: string;
  /**
   * `{ "*": false }` switches every tool off. OpenCode keeps this on the session for later prompts too,
   * so only use it on throwaway sessions.
   */
  tools?: Record<string, boolean>;
}

export interface MessageWithParts {
  info: Message;
  parts: Part[];
}

export interface RawModel {
  id: string;
  name: string;
}

export interface RawProvider {
  id: string;
  name: string;
  models: Record<string, RawModel>;
  base_url?: string;
}

/** Any server event. The shapes we rely on are listed in events.ts. */
export interface OpencodeEvent {
  type: string;
  properties: Record<string, unknown>;
}

export class OpencodeError extends Error {
  /** HTTP status from OpenCode, or 502 when it could not be reached. */
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "OpencodeError";
    this.status = status;
  }
}

export interface OpencodeApi {
  readonly runtime?: AgentRuntime;
  health(): Promise<boolean>;

  listProviders(): Promise<{ all: RawProvider[]; connected: string[] }>;
  /** Providers that are usable now, including models added by config or plugins. */
  configProviders(): Promise<RawProvider[]>;
  authMethods(): Promise<Record<string, ProviderAuthMethod[]>>;
  oauthAuthorize(providerID: string, method: number): Promise<ProviderAuthAuthorization>;
  /** For `auto` logins this stays open until the person finishes signing in. */
  oauthCallback(providerID: string, method: number, code?: string): Promise<void>;
  setApiKey(providerID: string, key: string): Promise<void>;
  configureProvider?(providerID: string, input: ProviderKeyInput): Promise<void>;
  removeAuth(providerID: string): Promise<void>;
  /** Make OpenCode reload providers. Interrupts running sessions. */
  dispose(): Promise<void>;

  listSessions(): Promise<Session[]>;
  createSession(title?: string, permission?: PermissionRuleset): Promise<Session>;
  deleteSession(sessionID: string): Promise<void>;
  /** Only sessions that are busy or retrying are listed. */
  sessionStatus(): Promise<Record<string, SessionStatus>>;
  abort(sessionID: string): Promise<void>;
  messages(sessionID: string): Promise<MessageWithParts[]>;
  deleteMessage(sessionID: string, messageID: string): Promise<void>;
  /** Send a message and wait for the whole reply. A model error comes back in `info.error`. */
  prompt(sessionID: string, input: PromptInput, signal?: AbortSignal): Promise<MessageWithParts>;

  /** Server events until the stream closes or `signal` aborts. */
  subscribe(signal: AbortSignal): Promise<AsyncIterable<OpencodeEvent>>;
  rejectPermission(requestID: string): Promise<void>;
  rejectQuestion(requestID: string): Promise<void>;

  mcpStatus(): Promise<Record<string, { status: string }>>;
  mcpConnect(name: string): Promise<void>;
}
