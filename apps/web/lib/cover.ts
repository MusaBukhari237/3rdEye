// The picture and colour of a to-do: what makes it recognisable at a glance.
import { COVER_ART, type CoverArt, type Todo } from "@thirdeye/contract";

/** Backdrop colour of each illustration in /public/art. */
export const ART_TINT: Record<CoverArt, string> = {
  bill: "#0091fc", call: "#10c7d5", car: "#ca2e50", chat: "#595ffa", code: "#0939ab", delivery: "#ea8f5c",
  design: "#9f28d1", document: "#455de9", email: "#2f88f8", food: "#e64126", health: "#4ecdb6", home: "#a0aff5",
  idea: "#fa9c1c", launch: "#ca33dc", meeting: "#8f73dc", money: "#3a9e39", people: "#f68472", plant: "#8edc6c",
  reading: "#f2ac5a", repair: "#6b84a4", routine: "#6eeee1", security: "#597521", server: "#17719f",
  shopping: "#e53e63", study: "#4b43e8", travel: "#1393da", video: "#f65463", writing: "#e4dd2d",
};

/** The word that comes first in the text decides ("Call the bank" is a call); on a tie, the order here. */
const WORDS: [CoverArt, RegExp][] = [
  ["video", /\b(watch|video|youtube|youtu\.be|reel|tiktok|podcast|film|edit the clip)\b/i],
  ["bill", /\b(bills?|invoices?|pay|payment|receipts?|fees?|subscription|renew)\b/i],
  ["money", /\b(money|salary|budget|bank|tax|taxes|price|pricing|refund|payout)\b/i],
  ["email", /\b(e-?mails?|inbox|reply|newsletter|gmail)\b/i],
  ["call", /\b(call|phone|ring|dial)\b/i],
  ["meeting", /\b(meeting|meet|interview|sync|appointment with)\b/i],
  ["chat", /\b(chat|message|whatsapp|slack|dm|text)\b/i],
  ["security", /\b(password|security|token|2fa|keys?|rotate|login|backup code)\b/i],
  ["server", /\b(server|vps|deploy|coolify|database|supabase|domain|hosting|backup|dns)\b/i],
  ["code", /\b(code|bug|fix the app|api|repo|github|refactor|developer|feature)\b/i],
  ["design", /\b(design|logo|figma|ui|ux|brand|banner|mockup)\b/i],
  ["launch", /\b(launch|ship|release|publish|campaign|ads?)\b/i],
  ["health", /\b(doctor|dentist|medicine|gym|workout|health|exercise|walk|sleep)\b/i],
  ["study", /\b(study|assignment|exam|quiz|course|lecture|lms|university|class|learn)\b/i],
  ["shopping", /\b(buy|shop|shopping|order|groceries|purchase)\b/i],
  ["delivery", /\b(deliver|delivery|parcel|courier|package|ship to)\b/i],
  ["food", /\b(food|cook|dinner|lunch|breakfast|recipe|restaurant)\b/i],
  ["travel", /\b(flight|travel|trip|visa|passport|hotel|ticket)\b/i],
  ["car", /\b(car|bike|fuel|mechanic|drive)\b/i],
  ["repair", /\b(repair|fix|broken|install|electrician|plumber)\b/i],
  ["plant", /\b(plants?|garden|water the)\b/i],
  ["home", /\b(home|house|clean|laundry|rent|room)\b/i],
  ["people", /\b(family|friend|team|hire|birthday|mom|dad)\b/i],
  ["reading", /\b(read|book|article|docs?|page)\b/i],
  ["writing", /\b(write|draft|post|blog|note|journal|plan)\b/i],
  ["document", /\b(document|contract|form|file|report|pdf|proposal|quotation)\b/i],
  ["idea", /\b(idea|think|brainstorm|decide|research)\b/i],
];

export function guessArt(text: string): CoverArt | null {
  let best: { art: CoverArt; at: number } | null = null;
  for (const [art, pattern] of WORDS) {
    const at = text.search(pattern);
    if (at >= 0 && (!best || at < best.at)) best = { art, at };
  }
  return best?.art ?? null;
}

/** Same words, same picture: a stable pick when nothing matches. */
function anyArt(text: string): CoverArt {
  const calm: CoverArt[] = ["idea", "writing", "document", "routine", "launch", "home"];
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return calm[hash % calm.length]!;
}

export interface Cover {
  src: string;
  tint: string;
  /** Built-in illustrations have a plain backdrop, so cards can extend them sideways. */
  art: CoverArt | null;
}

export const artCover = (art: CoverArt): Cover => ({ src: `/art/${art}.webp`, tint: ART_TINT[art], art });

export function coverOf(todo: Pick<Todo, "title" | "cover" | "project" | "gist" | "repeat">): Cover {
  const cover = todo.cover ?? "";
  const named = cover.startsWith("art:") ? cover.slice(4) : "";
  if ((COVER_ART as readonly string[]).includes(named)) return artCover(named as CoverArt);
  if (cover.startsWith("/files/")) return { src: `/api/proxy${cover}`, tint: "#28408f", art: null };
  return artCover(
    guessArt(todo.title) ?? guessArt(`${todo.project} ${todo.gist ?? ""}`) ?? (todo.repeat ? "routine" : anyArt(todo.title)),
  );
}

/** First plain sentence of the description, for to-dos that have no gist yet. */
export function gistOf(todo: Pick<Todo, "gist" | "description">): string {
  if (todo.gist) return todo.gist;
  const plain = (todo.description ?? "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\[\[([^\]|]+\|)?([^\]]+)\]\]/g, "$2")
    .replace(/[*_`#>]/g, "")
    .split("\n")
    .map((line) => line.replace(/^\s*[-\d.]+\s+/, "").trim())
    // A line ending in a colon only introduces the next one.
    .find((line) => line.length > 3 && !line.endsWith(":"));
  if (!plain) return "";
  return plain.length > 130 ? `${plain.slice(0, 127).trimEnd()}…` : plain;
}
