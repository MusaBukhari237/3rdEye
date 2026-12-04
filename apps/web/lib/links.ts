// Link detection for Capture and Library.

const LEADING = /^[<(\["'`]+/;
const TRAILING = /[.,;:!?>"'`\]}]$/;

function trimPunctuation(token: string): string {
  let out = token.replace(LEADING, "");
  for (;;) {
    if (TRAILING.test(out)) out = out.slice(0, -1);
    // Keep balanced brackets, as in wikipedia.org/wiki/Foo_(bar)
    else if (out.endsWith(")") && out.split(")").length > out.split("(").length) out = out.slice(0, -1);
    else return out;
  }
}

/** Returns the full URL if the token is a link, otherwise null. */
export function toUrl(token: string): string | null {
  const text = trimPunctuation(token.trim());
  if (!text || /\s/.test(text)) return null;
  let candidate: string;
  if (/^https?:\/\//i.test(text)) candidate = text;
  else if (/^www\./i.test(text)) candidate = `https://${text}`;
  // Bare domain with a path (youtu.be/abc). Without a path, "notes.md" would look like a link.
  else if (/^([a-z0-9-]+\.)+[a-z]{2,}\/\S*$/i.test(text)) candidate = `https://${text}`;
  else return null;
  try {
    const url = new URL(candidate);
    if (url.hostname !== "localhost" && !/[^.]\.[^.]/.test(url.hostname)) return null;
    return candidate;
  } catch {
    return null;
  }
}

/** All links in a block of text (one per line, space or comma separated), without duplicates. */
export function extractUrls(text: string): string[] {
  const found = new Set<string>();
  for (const token of text.split(/\s+|,(?=\s*(?:https?:\/\/|www\.))/i)) {
    const url = toUrl(token);
    if (url) found.add(url);
  }
  return [...found];
}

/** "link" when the text is nothing but links, otherwise "text". */
export function detectKind(content: string): "text" | "link" {
  const tokens = content.trim().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => toUrl(t) !== null) ? "link" : "text";
}
