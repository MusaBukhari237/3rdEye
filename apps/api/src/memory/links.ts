import path from "node:path";

function target(link: string): { name: string; suffix: string } {
  const separator = link.search(/[|#]/);
  return separator < 0 ? { name: link.trim(), suffix: "" } : {
    name: link.slice(0, separator).trim(),
    suffix: link.slice(separator),
  };
}

export const wikiLinks = () => /(?<!\\)\[\[([^\[\]\r\n]+)\]\]/g;
const links = () => /^(?: {0,3})(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}(?:`{3,}|~{3,})[^\n]*$|$(?![\s\S]))|`+[^\n]+?`+|(?<!\\)\[\[([^\[\]\r\n]+)\]\]|(?<![!\\])\[([^\[\]\r\n]+)\]\((<[^>\n]+>|[^\s()]+)([ \t]+(?:"[^"\n]*"|'[^'\n]*'))?\)/gm;
const withoutExtension = (name: string) => name.replace(/\.md$/i, "");
const key = (name: string) => withoutExtension(name).normalize("NFC").toLowerCase();

export function linkResolver(notes: Iterable<string>) {
  const byPath = new Map<string, string>();
  const byName = new Map<string, string[]>();
  for (const note of notes) {
    byPath.set(key(note), note);
    const basename = key(path.posix.basename(note));
    const matches = byName.get(basename) ?? [];
    matches.push(note);
    byName.set(basename, matches);
  }
  return (from: string, link: string): string | undefined => {
    const { name } = target(link);
    if (!name) return undefined; // A heading in the same note.
    const near = byPath.get(key(path.posix.normalize(path.posix.join(path.posix.dirname(from), name))));
    if (name.startsWith("./") || name.startsWith("../")) return near;
    if (name.includes("/")) return byPath.get(key(name.replace(/^\//, ""))) ?? near;
    const matches = byName.get(key(name));
    return near ?? (matches?.length === 1 ? matches[0] : undefined);
  };
}

function markdownLink(url: string) {
  const raw = url.startsWith("<") ? url.slice(1, -1) : url;
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(raw)) return undefined;
  const hash = raw.indexOf("#");
  try {
    const name = decodeURIComponent(hash === -1 ? raw : raw.slice(0, hash));
    if (!/\.md$/i.test(name)) return undefined;
    return { name, fragment: hash === -1 ? "" : raw.slice(hash) };
  } catch { return undefined; }
}

export function noteLinks(text: string, from: string, resolve: ReturnType<typeof linkResolver>) {
  return Array.from(text.matchAll(links())).flatMap((match) => {
    const markdown = match[3] ? markdownLink(match[3]) : undefined;
    const name = match[1] ?? (markdown ? markdownTarget(markdown.name) : undefined);
    const to = name ? resolve(from, name) : undefined;
    return to ? [{ to, offset: match.index! }] : [];
  });
}

function markdownTarget(name: string) {
  return name.startsWith("/") || name.startsWith("./") || name.startsWith("../") ? name : `./${name}`;
}

export function rewriteLinks(
  content: string, from: string, to: string, moved: ReadonlyMap<string, string>,
  resolve: ReturnType<typeof linkResolver>,
): string {
  return content.replace(links(), (full: string, wiki?: string, label?: string, url?: string, tooltip?: string) => {
    const markdown = url ? markdownLink(url) : undefined;
    const name = wiki ?? (markdown ? markdownTarget(markdown.name) : undefined);
    if (!name) return full;
    const destination = resolve(from, name);
    if (!destination) return full;
    // A moved note can lose its relative links to other notes as well.
    if (!moved.has(destination) && from === to) return full;
    const absolute = moved.get(destination) ?? destination;
    // Explicit relative targets disambiguate a root note from a nearby file of the same name.
    const relative = path.posix.relative(path.posix.dirname(to), absolute);
    const targetPath = relative.startsWith("../") ? relative : `./${relative}`;
    if (markdown) {
      const encoded = targetPath.split("/").map(encodeURIComponent).join("/");
      return `[${label}](${encoded}${markdown.fragment}${tooltip ?? ""})`;
    }
    const wikiTarget = target(name);
    const shown = /\.md$/i.test(wikiTarget.name) ? targetPath : withoutExtension(targetPath);
    return `[[${shown}${wikiTarget.suffix}]]`;
  });
}
