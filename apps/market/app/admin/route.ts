import { createHash, timingSafeEqual } from "node:crypto";
import { CATEGORY_WORDS, type ToolManifest } from "@thirdeye/contract/tools";
import { edit, list, origin, publish, refresh, remove } from "../../src/market";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorize(request: Request) {
  const expected = process.env.MARKET_ADMIN_TOKEN;
  if (!expected) return new Response("Set the store owner password in MARKET_ADMIN_TOKEN.", { status: 503 });
  const header = request.headers.get("authorization") ?? "";
  const basic = /^Basic ([a-zA-Z0-9+/=]+)$/i.exec(header)?.[1];
  const pair = basic && Buffer.from(basic, "base64").toString();
  const supplied = pair && pair.includes(":") ? pair.slice(pair.indexOf(":") + 1) : /^Bearer (.+)$/i.exec(header)?.[1] ?? "";
  const hash = (value: string) => createHash("sha256").update(value).digest();
  if (!timingSafeEqual(hash(expected), hash(supplied))) return new Response("Sign in with the store owner password.", {
    status: 401, headers: { "www-authenticate": 'Basic realm="3rdEye Tools"', "cache-control": "no-store" },
  });
}

const STYLE = `
:root{color-scheme:light dark;--bg:#eef1fb;--card:#fff;--line:rgb(27 39 94/.12);--fg:#0d1230;--muted:#4b5378;--ink:#0d1020;--ink-fg:#fff;--bad:#c4153f}
@media (prefers-color-scheme:dark){:root{--bg:#070a16;--card:#10152a;--line:rgb(255 255 255/.12);--fg:#f4f6ff;--muted:#b3bbd9;--ink:#fff;--ink-fg:#0a0e1e;--bad:#ff9aae}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 ui-sans-serif,system-ui,"Segoe UI",sans-serif}
main{width:min(56rem,100% - 2rem);margin:2.5rem auto 4rem;display:grid;gap:1rem}
h1{margin:0;font-size:2rem;font-weight:500;letter-spacing:-.03em}h2{margin:1.5rem 0 0;font-size:1rem;font-weight:500;color:var(--muted)}
form,fieldset{display:grid;gap:.75rem;margin:0;padding:1.25rem;border:1px solid var(--line);border-radius:1.25rem;background:var(--card)}
fieldset{padding:0;border:0}legend{float:left;width:100%;font-size:1.2rem;font-weight:500}
label{display:grid;gap:.3rem;font-size:.875rem;color:var(--muted)}label:has(input[type=checkbox]){display:flex;align-items:center;gap:.5rem;color:var(--fg)}
input:not([type=checkbox]),textarea,select{width:100%;min-height:2.6rem;padding:.5rem .8rem;border:1px solid var(--line);border-radius:.8rem;background:transparent;color:var(--fg);font:inherit}
textarea{min-height:7rem;resize:vertical}
.row{display:flex;flex-wrap:wrap;gap:.5rem 1.25rem;align-items:center}
button{min-height:2.6rem;padding:0 1.1rem;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--fg);font:inherit;cursor:pointer}
button[value=add],button[value=edit]{border-color:transparent;background:var(--ink);color:var(--ink-fg)}button[value=remove]{color:var(--bad)}
p{margin:0}.repo{font-size:.8125rem;color:var(--muted);overflow-wrap:anywhere}.bad{color:var(--bad)}a{color:inherit}
`;

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const categories = Object.keys(CATEGORY_WORDS) as ToolManifest["category"][];
const h = (html: string, status = 200) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Tool store admin</title><style>${STYLE}</style><main>${html}</main></html>`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'" } });

export function GET(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;
  const tools = list("", true);
  return h(`<h1>Tool store</h1>
    <form method="post"><label>Public repository <input name="repo" required type="url" maxlength="2048"></label>
    <label>Branch or tag, if not the main one <input name="ref" maxlength="120"></label><div class="row"><button name="action" value="add">Add tool</button></div></form>
    <h2>${tools.length ? `${tools.length} tool${tools.length === 1 ? "" : "s"}` : "No tools yet"}</h2>
    ${tools.map((tool) => `<form method="post"><fieldset><legend>${escape(tool.manifest.name)}</legend>
      <input type="hidden" name="id" value="${escape(tool.id)}"><p class="repo">${escape(tool.repo)} · ${escape(tool.ref.slice(0, 12))}${"hidden" in tool && tool.hidden ? " · hidden" : ""}</p>
      <label>Name <input name="name" value="${escape(tool.manifest.name)}" required maxlength="70"></label>
      <label>Tagline <input name="tagline" value="${escape(tool.manifest.tagline)}" required maxlength="70"></label>
      <label>About <textarea name="about" required maxlength="12000">${escape(tool.manifest.about)}</textarea></label>
      <label>Category <select name="category">${categories.map((name) => `<option value="${name}" ${name === tool.manifest.category ? "selected" : ""}>${CATEGORY_WORDS[name]}</option>`).join("")}</select></label>
      <div class="row"><label><input type="checkbox" name="hidden" ${"hidden" in tool && tool.hidden ? "checked" : ""}> Hide</label>
      <label><input type="checkbox" name="featured" ${tool.featured ? "checked" : ""}> Pick it</label></div>
      <div class="row"><button name="action" value="edit">Save changes</button>
      <button name="action" value="refresh" formnovalidate>Refresh from repository</button>
      <button name="action" value="remove" formnovalidate>Remove</button></div>
    </fieldset></form>`).join("")}`);
}

async function form(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) throw new Error("Use the store form.");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("The form was empty.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > 40_000) {
      await reader.cancel();
      throw new Error("The form is too long.");
    }
    chunks.push(next.value);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString());
}

export async function POST(request: Request) {
  const denied = authorize(request);
  if (denied) return denied;
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      (request.headers.has("origin") && request.headers.get("origin") !== origin(request))) {
    return h("<p>Open the admin page and try again.</p>", 403);
  }
  try {
    const data = await form(request);
    const field = (name: string) => (data.get(name) ?? "").trim();
    const id = field("id");
    switch (field("action")) {
      case "add":
        await publish(field("repo"), field("ref") || undefined);
        break;
      case "refresh":
        await refresh(id);
        break;
      case "edit":
        edit(id, { name: field("name"), tagline: field("tagline"), about: field("about"),
          category: field("category") as ToolManifest["category"] }, { hidden: data.has("hidden"), featured: data.has("featured") });
        break;
      case "remove":
        remove(id);
        break;
      default:
        throw new Error("Choose an action.");
    }
    return new Response(null, { status: 303, headers: { location: "/admin", "cache-control": "no-store" } });
  } catch (error) {
    return h(`<p class="bad">${escape(error instanceof Error ? error.message.slice(0, 250) : "Could not save the tool.")}</p><p><a href="/admin">Back to tools</a></p>`, 400);
  }
}
