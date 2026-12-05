import type { ConnectionKind } from "@thirdeye/contract/agents";

/** Logo and colours of each kind of AI account. No logo = its first letter. */
const MARK: Record<ConnectionKind, { name: string; logo?: string; color: string }> = {
  claude: { name: "Claude", logo: "claude", color: "#d97757" },
  anthropic: { name: "Anthropic", logo: "anthropic", color: "#c2613f" },
  codex: { name: "Codex", logo: "openai", color: "#111318" },
  openai: { name: "OpenAI", logo: "openai", color: "#0d8a6a" },
  antigravity: { name: "Antigravity", logo: "googlegemini", color: "#4f7df5" },
  gemini: { name: "Gemini", logo: "googlegemini", color: "#8e75b2" },
  grok: { name: "Grok", logo: "x", color: "#111318" },
  opencode: { name: "OpenCode", logo: "opencode", color: "#3b3f4a" },
  openrouter: { name: "OpenRouter", logo: "openrouter", color: "#6467f2" },
  ollama: { name: "Ollama", logo: "ollama", color: "#3b3f4a" },
  custom: { name: "Your own", color: "#5b6b8f" },
};

/** An app-like tile with the maker's logo. `plain` draws only the logo, in the text colour. */
export function ConnectionMark({ kind, size = 40, plain = false }: { kind: ConnectionKind; size?: number; plain?: boolean }) {
  const { name, logo, color } = MARK[kind];
  const mask = logo && `url(/logos/${logo}.svg) center/contain no-repeat`;
  const glyph = mask ? (
    <span className="block bg-current" style={{ width: plain ? "100%" : "54%", height: plain ? "100%" : "54%", mask, WebkitMask: mask }} />
  ) : (
    <span className="font-semibold" style={{ fontSize: `${(size * (plain ? 0.8 : 0.42)) / 16}rem` }}>
      {name[0]}
    </span>
  );
  const box = { width: `${size / 16}rem`, height: `${size / 16}rem` };
  return plain ? (
    <span aria-hidden="true" className="grid shrink-0 place-items-center" style={box}>
      {glyph}
    </span>
  ) : (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-[28%] text-white"
      style={{ ...box, background: `linear-gradient(160deg, color-mix(in oklab, ${color}, white 16%), ${color})`, boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.28), var(--shadow)" }}
    >
      {glyph}
    </span>
  );
}
