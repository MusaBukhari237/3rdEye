import path from "node:path";

function target(link: string): { name: string; suffix: string } {
  const separator = link.search(/[|#]/);
  return separator < 0 ? { name: link.trim(), suffix: "" } : {
    name: link.slice(0, separator).trim(),
    suffix: link.slice(separator),
  };
}

export const wikiLinks = () => /(?<!\\)\[\[([^\[\]\r\n]+)\]\]/g;
const withoutExtension = (name: string) => name.replace(/\.md$/i, "");
const key = (name: string) => withoutExtension(name).toLowerCase();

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

export function rewriteLinks(
  content: string, from: string, to: string, oldPath: string, newPath: string,
  resolve: ReturnType<typeof linkResolver>,
): string {
  return content.replace(wikiLinks(), (full: string, inner: string) => {
    const destination = resolve(from, inner);
    if (!destination) return full;
    const { name, suffix } = target(inner);
    // A moved note can lose its relative links to other notes as well.
    if (destination !== oldPath && from === to) return full;
    const absolute = destination === oldPath ? newPath : destination;
    // Explicit relative targets disambiguate a root note from a nearby file of the same name.
    const relative = path.posix.relative(path.posix.dirname(to), absolute);
    const targetPath = relative.startsWith("../") ? relative : `./${relative}`;
    const shown = /\.md$/i.test(name) ? targetPath : withoutExtension(targetPath);
    return `[[${shown}${suffix}]]`;
  });
}
