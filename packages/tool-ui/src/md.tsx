import type { ComponentChildren, JSX } from "preact";

/** The few parts of Markdown an AI uses in short texts. Everything becomes text nodes, so outside words can't add HTML. */
export function Md({ text }: { text: string }) {
  const blocks: JSX.Element[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const close = () => {
    if (!list) return;
    const items = list.items.map((item, i) => <li key={i}>{inline(item)}</li>);
    blocks.push(list.ordered ? <ol>{items}</ol> : <ul>{items}</ul>);
    list = null;
  };
  for (const line of text.split("\n")) {
    const item = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (item) {
      const ordered = item[1] !== undefined;
      if (list && list.ordered !== ordered) close();
      list ??= { ordered, items: [] };
      list.items.push(item[2]!);
      continue;
    }
    close();
    const head = /^#{1,4}\s+(.*)$/.exec(line);
    if (head) blocks.push(<h4>{inline(head[1]!)}</h4>);
    else if (line.startsWith(">")) blocks.push(<blockquote>{inline(line.replace(/^>\s?/, ""))}</blockquote>);
    else if (line.trim()) blocks.push(<p>{inline(line)}</p>);
  }
  close();
  return <div class="te-prose">{blocks}</div>;
}

function inline(text: string): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()]*[^\s<>().,!?])|\*(\S[^*]*)\*/g;
  let from = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > from) out.push(text.slice(from, match.index));
    const [all, bold, code, label, link, bare, soft] = match;
    if (bold) out.push(<b>{bold}</b>);
    else if (code) out.push(<code>{code}</code>);
    else if (link ?? bare)
      out.push(
        <a href={link ?? bare} target="_blank" rel="noreferrer">
          {label ?? bare!.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48)}
        </a>,
      );
    else if (soft) out.push(<em>{soft}</em>);
    from = match.index + all.length;
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}
