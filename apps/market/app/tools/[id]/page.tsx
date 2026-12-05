import { CATEGORY_WORDS, PERMISSION_WORDS } from "@thirdeye/contract/tools";
import { notFound } from "next/navigation";
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { get } from "../../../src/market";
import { AddButton } from "./AddButton";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const tool = get((await params).id, "");
  return tool ? { title: `${tool.manifest.name} · Tools for 3rdEye`, description: tool.manifest.tagline } : {};
}

/** **bold** inside a line. */
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => part.startsWith("**") && part.endsWith("**") ? <b key={index}>{part.slice(2, -2)}</b> : <Fragment key={index}>{part.replace(/[`_]/g, "")}</Fragment>);
}

/** A small, safe reading of the tool's Markdown: headings, lists and paragraphs. */
function About({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, "").split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  return (
    <div className="prose">
      {blocks.map((block, index) => {
        if (/^#{1,6}\s/.test(block)) return <h3 key={index}>{inline(block.replace(/^#+\s*/, ""))}</h3>;
        const lines = block.split("\n");
        if (lines.every((line) => /^\s*[-*]\s/.test(line))) return <ul key={index}>{lines.map((line, i) => <li key={i}>{inline(line.replace(/^\s*[-*]\s/, ""))}</li>)}</ul>;
        return <p key={index}>{inline(lines.join(" "))}</p>;
      })}
    </div>
  );
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const tool = get((await params).id, "");
  if (!tool) notFound();
  const { manifest } = tool;
  const facts = [
    CATEGORY_WORDS[manifest.category],
    manifest.page && "Has a page",
    manifest.widgets?.length && "Cards for Today",
    manifest.heartbeat && "Works by itself",
    `Version ${manifest.version}`,
  ].filter(Boolean) as string[];
  return (
    <>
      <a className="back" href="/">← All tools</a>
      <article className="tool">
        <div className="tool-art" style={{ "--tint": manifest.tint } as CSSProperties}>
          {tool.cover_url && <img src={tool.cover_url} alt="" />}
        </div>
        <div className="tool-side">
          <h1>{manifest.name}</h1>
          <p className="tagline">{manifest.tagline}</p>
          <div className="facts">{facts.map((fact) => <span key={fact}>{fact}</span>)}</div>
          <AddButton repo={tool.repo} name={manifest.name} />
          <section className="panel">
            <h2>It may</h2>
            {manifest.permissions.length ? (
              <ul>{manifest.permissions.map((permission) => <li key={permission} data-care={!!PERMISSION_WORDS[permission].care}>{PERMISSION_WORDS[permission].text}</li>)}</ul>
            ) : <p className="none">Nothing of yours. It only shows things.</p>}
          </section>
          <p className="repo">By {manifest.author} · <a href={tool.repo}>{tool.repo.replace(/^https:\/\//, "")}</a></p>
        </div>
        <About text={manifest.about} />
        {tool.screenshots.length > 0 && <div className="shots">{tool.screenshots.map((src, index) => <img key={src} src={src} alt={`${manifest.name}, picture ${index + 1}`} loading="lazy" />)}</div>}
      </article>
    </>
  );
}
