import { CATEGORY_WORDS } from "@thirdeye/contract/tools";
import type { CSSProperties } from "react";
import { list } from "../src/market";

export const dynamic = "force-dynamic";

type Kind = keyof typeof CATEGORY_WORDS;

export default async function Page({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const tools = list("");
  const { c } = await searchParams;
  const kind = c && c in CATEGORY_WORDS ? (c as Kind) : null;
  const kinds = (Object.keys(CATEGORY_WORDS) as Kind[]).filter((id) => tools.some((tool) => tool.manifest.category === id));
  const shown = kind ? tools.filter((tool) => tool.manifest.category === kind) : tools;
  return (
    <>
      <section className="hero">
        <h1>Give 3rdEye more to look after.</h1>
        <p>Each tool adds a page, cards for Today and work it does by itself. You see what it may touch before you add it, and you can take it out again in a click.</p>
      </section>

      {kinds.length > 1 && (
        <nav className="kinds" aria-label="Kinds of tools">
          <a href="/" aria-current={kind ? undefined : "page"}>All</a>
          {kinds.map((id) => <a key={id} href={`/?c=${id}`} aria-current={kind === id ? "page" : undefined}>{CATEGORY_WORDS[id]}</a>)}
        </nav>
      )}

      {shown.length ? (
        <ul className="grid">
          {shown.map((tool, index) => (
            <li key={tool.id} className={index === 0 && !kind && tool.featured ? "card wide" : "card"} style={{ "--i": index } as CSSProperties}>
              <a href={`/tools/${tool.id}`} style={{ display: "contents" }}>
                <div className="card-art" style={{ "--tint": tool.manifest.tint } as CSSProperties}>
                  {tool.cover_url && <img src={tool.cover_url} alt="" loading={index > 3 ? "lazy" : undefined} />}
                  {tool.featured && <b>Picked</b>}
                </div>
                <div className="card-text">
                  <h2>{tool.manifest.name}</h2>
                  <p>{tool.manifest.tagline}</p>
                  <small>{CATEGORY_WORDS[tool.manifest.category]} · by {tool.manifest.author}</small>
                </div>
              </a>
            </li>
          ))}
        </ul>
      ) : <p className="empty">No tools here yet. Soon.</p>}

      <ol className="how" aria-label="How to add one">
        <li><b>1</b><strong>Pick one here</strong><span>Read what it does and what it may use.</span></li>
        <li><b>2</b><strong>Add it to your 3rdEye</strong><span>Or open Tools in 3rdEye and paste its link.</span></li>
        <li><b>3</b><strong>It sets itself up</strong><span>It asks only what it needs. Nothing runs before you say yes.</span></li>
      </ol>
    </>
  );
}
