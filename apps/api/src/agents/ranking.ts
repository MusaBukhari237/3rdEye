import type { ConnectionKind, Model, ModelRole } from "@thirdeye/contract/agents";

type Rule = readonly [ConnectionKind, RegExp?];
const everyday: Rule[] = [
  ["claude", /opus/i], ["codex", /sol/i], ["antigravity"], ["claude", /sonnet/i], ["grok"],
  ["gemini", /pro/i], ["openai"], ["openrouter", /sonnet|sol|flash|auto/i], ["opencode"], ["ollama"],
  ["anthropic"], ["claude"], ["codex"], ["gemini"], ["openrouter"], ["custom"],
];
const quick: Rule[] = [["codex", /luna/i], ["claude", /haiku/i], ["gemini", /flash-lite/i], ["openrouter", /mini|nano|flash|free/i]];
const watching: Rule[] = [["antigravity"], ["gemini", /flash/i], ["gemini"], ...everyday];
const ranking: Record<ModelRole, Rule[]> = {
  chat: everyday, page: everyday, work: everyday, fallback: everyday, quick: [...quick, ...everyday], vision: everyday,
  voice: watching, video: watching, image: [["codex"], ["openai"], ["gemini"], ["openrouter"]],
};

export function suitable(role: ModelRole, model: Model): boolean {
  if (role === "vision") return model.caps.image;
  if (role === "voice") return model.caps.audio;
  if (role === "video") return model.caps.video;
  if (role === "image") return model.caps.draws;
  return !(model.caps.audio && model.kind === "openrouter") && !/embed|whisper|tts|realtime|image|dall-e|moderation|rerank|transcribe|imagen|veo|aqa/i.test(model.id.split("/").at(-1)!);
}

export function rank(role: ModelRole, models: Model[]): Model[] {
  const score = (model: Model) => {
    if (model.kind === "opencode" && !model.free && !["quick", "vision", "voice", "video", "image"].includes(role)) return 95;
    if (role === "quick" && model.free && !quick.some(([kind, pattern]) => kind === model.kind && pattern?.test(model.id))) return quick.length - 0.5;
    const found = ranking[role].findIndex(([kind, pattern]) => kind === model.kind && (!pattern || pattern.test(model.id)));
    return found < 0 ? 100 : found;
  };
  return models.filter((model) => suitable(role, model)).sort((a, b) =>
    score(a) - score(b) || Number(b.free) - Number(a.free) || b.id.localeCompare(a.id, undefined, { numeric: true }));
}

export function effortFor(model: Model, effort: string | undefined, role?: ModelRole): string {
  if (effort && model.efforts.includes(effort)) return effort;
  if ((role === "quick" || role === "page") && model.efforts.includes("low")) return "low";
  return model.default_effort;
}
