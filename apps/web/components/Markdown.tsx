"use client";

import Link from "next/link";
import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

/** [[Note]] and [[Note|shown text]] become links to the Memory page. Code is left alone. */
export function linkNotes(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/!?\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, note: string, shown?: string) => {
            const target = encodeURIComponent(note.split("#")[0]!.trim()).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
            return `[${(shown ?? note).trim()}](/memory?note=${target})`;
          }),
    )
    .join("");
}

const link = (href: string | undefined, children: React.ReactNode) =>
  href?.startsWith("/memory?note=") ? (
    <Link href={href} onClick={(event) => event.stopPropagation()}>
      {children}
    </Link>
  ) : (
  <a href={href} target="_blank" rel="noopener noreferrer" onClick={(event) => event.stopPropagation()}>
    {children}
  </a>
);

const components: Components = {
  a: ({ href, children }) => link(href, children),
  // Images become links: text written by agents must not make the browser call other sites by itself.
  img: ({ src, alt }) => (typeof src === "string" && src ? link(src, alt || "Image") : null),
};

const withCheckboxes: Components = {
  ...components,
  input: ({ checked }) => (
    <input
      type="checkbox"
      checked={!!checked}
      readOnly
      aria-label="Done"
      className="mr-2 size-5 translate-y-1 cursor-pointer appearance-none rounded-md border-2 border-muted/60 bg-[length:80%] bg-center bg-no-repeat checked:border-lime checked:bg-lime checked:bg-[url('data:image/svg+xml;utf8,<svg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2024%2024%22%20fill=%22none%22%20stroke=%22black%22%20stroke-width=%224%22%20stroke-linecap=%22round%22%20stroke-linejoin=%22round%22><path%20d=%22m5%2012.5%204.5%204.5L19%207.5%22/></svg>')]"
    />
  ),
};

/** Raw HTML in the source is not rendered. */
export const Markdown = memo(function Markdown({
  children,
  className = "",
  checkboxes = false,
}: {
  children: string;
  className?: string;
  /** Let the checkboxes be pressed. The caller handles the click. */
  checkboxes?: boolean;
}) {
  return (
    <div className={`md ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={checkboxes ? withCheckboxes : components}>
        {linkNotes(children)}
      </ReactMarkdown>
    </div>
  );
});
