import { execFileSync } from "node:child_process";
import path from "node:path";
import { inflateRawSync, inflateSync } from "node:zlib";
import { parseHTML } from "linkedom";
import { badRequest } from "../errors.js";

const REDACTED = "[removed]";
export const LOCAL_TEXT_BYTES = 6 * 1024 * 1024;
const ENTROPY_TOKEN = /[A-Za-z0-9+_\/-]{24,}={0,2}/g;
const SECRET_FIELD = /(?:password|passwd|passphrase|secret|authorization|cookie|(?:api|access|private|client|signing)[ _-]?key|token|credential)/i;

function highEntropy(value: string) {
  if (!/[A-Za-z]/.test(value)) return false;
  const digits = /[0-9]/.test(value);
  if (!digits && (!/[A-Z]/.test(value) || !/[a-z]/.test(value))) return false;
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  const entropy = [...counts.values()].reduce((sum, count) => {
    const rate = count / value.length;
    return sum - rate * Math.log2(rate);
  }, 0);
  const hex = /^[a-f0-9]{24,}$/i.test(value);
  return entropy >= (hex ? 3.3 : digits ? 4.1 : 4.35);
}

export function redact(text: string): string {
  return text
    .replace(/-----BEGIN [^\r\n-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^\r\n-]*PRIVATE KEY-----|$)/gi, REDACTED)
    .replace(/\b(?:sk-[a-z\d_-]{12,}|gh[pousr]_[a-z\d_]{12,}|github_pat_[a-z\d_]{12,}|xox[a-z]-[a-z\d-]{12,}|AIza[a-z\d_-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\b/gi, REDACTED)
    .replace(/\b(?:bearer|basic)\s+[a-z0-9+/_.=-]{8,}/gi, REDACTED)
    .replace(/\b([\w.-]*(?:password|passwd|passphrase|secret|authorization|cookie|(?:api|access|private|client|signing)[ _-]?key|token|credential)[\w.-]*["']?(?:\s*[:=]\s*|\s+is\s+))(?:\[removed\]|"(?:\\.|[^"\\\r\n])*"|'[^'\r\n]*'|[^\s,;\]}]+)/gi, `$1${REDACTED}`)
    .replace(/(\b(?:https?|s?ftp|postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/)[^\s/@]+:[^\s/@]+@/gi, `$1${REDACTED}@`)
    .replace(ENTROPY_TOKEN, (value) => highEntropy(value) ? REDACTED : value)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

const ZIP_EXPANDED = 72 * 1024 * 1024;
function* zipFiles(data: Buffer, wanted: (name: string) => boolean, budget: { remaining: number }) {
  let end = data.length - 22;
  while (end >= Math.max(0, data.length - 65_557)) {
    if (data.readUInt32LE(end) === 0x06054b50 && end + 22 + data.readUInt16LE(end + 20) === data.length) break;
    end--;
  }
  if (end < Math.max(0, data.length - 65_557) || data.readUInt32LE(end + 4) !== 0) throw badRequest("This ZIP file could not be read");
  const count = data.readUInt16LE(end + 10);
  const start = data.readUInt32LE(end + 16);
  if (start + data.readUInt32LE(end + 12) > end || count > 20_000) throw badRequest("This ZIP file is too large or damaged");
  let offset = start;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) throw badRequest("This ZIP file is damaged");
    const flag = data.readUInt16LE(offset + 8);
    const method = data.readUInt16LE(offset + 10);
    const packed = data.readUInt32LE(offset + 20);
    const size = data.readUInt32LE(offset + 24);
    const nameSize = data.readUInt16LE(offset + 28);
    const local = data.readUInt32LE(offset + 42);
    const name = data.toString("utf8", offset + 46, offset + 46 + nameSize);
    offset += 46 + nameSize + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
    if (offset > end) throw badRequest("This ZIP file is damaged");
    if (!wanted(name)) continue;
    if (name.split(/[\\/]/).some((part) => part === "..") || /^[\\/]|^[a-z]:/i.test(name)) continue;
    if (flag & 1 || ![0, 8].includes(method)) throw badRequest("Unlock or re-export this ZIP file first");
    if ((budget.remaining -= size) < 0) throw badRequest("The notes in this ZIP are too large. Export them in smaller groups.");
    if (local + 30 > start || data.readUInt32LE(local) !== 0x04034b50) throw badRequest("This ZIP file is damaged");
    const begin = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    if (begin + packed > start || (method === 0 && packed !== size)) throw badRequest("This ZIP file is damaged");
    const bytes = data.subarray(begin, begin + packed);
    const contents = method === 0 ? bytes : inflateRawSync(bytes, { maxOutputLength: Math.max(1, size) });
    if (contents.length !== size) throw badRequest("This ZIP file is damaged");
    yield { name, contents };
  }
}

function textLayer(data: Buffer) {
  const pdf = data.toString("latin1");
  let result = "";
  const decode = (value: string) => {
    if (!value.startsWith("<")) {
      return value.slice(1, -1).replace(/\\([0-7]{1,3}|[nrtbf()\\]|\r?\n)/g, (_, escaped: string) =>
        /^[0-7]/.test(escaped) ? String.fromCharCode(parseInt(escaped, 8)) :
          ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "\n": "", "\r\n": "" }[escaped] ?? escaped));
    }
    const bytes = Buffer.from(value.slice(1, -1).replace(/\s/g, ""), "hex");
    return bytes[0] === 0xfe && bytes[1] === 0xff && bytes.length % 2 === 0
      ? Buffer.from(bytes.subarray(2)).swap16().toString("utf16le") : new TextDecoder("windows-1252").decode(bytes);
  };
  const literal = /\((?:\\[\s\S]|[^\\()])*\)|<[a-f\d\s]+>/gi;
  for (const match of pdf.matchAll(/(<<[^<>]{0,4096}>>)[ \t\r\n]*stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const meta = match[1]!;
    if (/\/Filter\b/.test(meta) && !/\/Filter\s*\/FlateDecode\b/.test(meta)) continue;
    let stream = match[2]!;
    if (/\/FlateDecode\b/.test(meta)) {
      try { stream = inflateSync(Buffer.from(stream, "latin1"), { maxOutputLength: LOCAL_TEXT_BYTES }).toString("latin1"); }
      catch { continue; }
    }
    for (const block of stream.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)) {
      for (const command of block[1]!.matchAll(/(\[(?:[^\]]|\\\]){0,12000}\]|\((?:\\[\s\S]|[^\\()])*\)|<[a-f\d\s]+>)\s*(?:Tj|TJ|'|")/gi)) {
        result += [...command[1]!.matchAll(literal)].map((item) => decode(item[0])).join("") + "\n";
        if (result.length >= LOCAL_TEXT_BYTES) return result;
      }
    }
  }
  return result;
}

function pdfText(data: Buffer, filename?: string) {
  if (filename) {
    try {
      return execFileSync("pdftotext", ["-enc", "UTF-8", "-q", filename, "-"], {
        windowsHide: true, timeout: 15_000, maxBuffer: LOCAL_TEXT_BYTES, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
      });
    } catch { /* Use the embedded text layer when this computer has no PDF reader. */ }
  }
  return textLayer(data);
}

const textFor = (data: Buffer) => data[0] === 0xff && data[1] === 0xfe
  ? data.subarray(2).toString("utf16le") : data[0] === 0xfe && data[1] === 0xff && data.length % 2 === 0
    ? Buffer.from(data.subarray(2)).swap16().toString("utf16le") : data.toString("utf8").replace(/^\uFEFF/, "");
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? value as Record<string, unknown> : {};
const strings = (value: unknown): string[] => typeof value === "string" ? [value] : Array.isArray(value)
  ? value.flatMap((item) => typeof item === "string" ? [item] : ("text" in asRecord(item) ? strings(asRecord(item).text) : [])) : [];

function* jsonText(text: string) {
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw badRequest("This JSON file could not be read"); }
  const record = asRecord(value);
  const list = Array.isArray(value) ? value : Array.isArray(record.conversations) ? record.conversations :
    Array.isArray(record.notes) ? record.notes : [value];
  for (const item of list) {
    const row = asRecord(item);
    const title = typeof row.title === "string" ? row.title : typeof row.name === "string" ? row.name : undefined;
    if (row.mapping || Array.isArray(row.chat_messages)) {
      const messages = Array.isArray(row.chat_messages) ? row.chat_messages.map(asRecord)
        : Object.values(asRecord(row.mapping)).map((entry) => asRecord(asRecord(entry).message));
      const text = messages.flatMap((message) => {
        const role = asRecord(message.author).role ?? message.sender;
        if (!["user", "human", "assistant"].includes(String(role))) return [];
        const words = strings(message.text).length ? strings(message.text) :
          strings(asRecord(message.content).parts ?? message.content);
        return words.length ? [`${role === "assistant" ? "Assistant" : "Owner"}: ${words.join("\n")}`] : [];
      }).join("\n\n");
      if (text) yield { title, text };
    } else if (typeof row.textContent === "string" || Array.isArray(row.listContent)) {
      if (row.isTrashed === true) continue;
      yield { title, text: [row.textContent, ...((row.listContent ?? []) as Record<string, unknown>[]).map((item) =>
        `${item.isChecked ? "[x]" : "[ ]"} ${item.text ?? ""}`)].filter(Boolean).join("\n") };
    } else {
      yield { title, text: JSON.stringify(item, (key, value: unknown) => SECRET_FIELD.test(key) ? REDACTED : value, 2) };
    }
  }
}

const readableExtension = /\.(?:md|markdown|mdc|txt|csv|json|html?|docx|pdf|zip)$/i;
export const isReadable = (name: string) => readableExtension.test(name) || /(?:^|[\\/])\.cursorrules$/i.test(name);

function csvText(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if (!quoted && [",", "\n", "\r"].includes(char)) {
      row.push(field);
      field = "";
      if (char !== ",") {
        rows.push(row);
        row = [];
        if (char === "\r" && text[index + 1] === "\n") index++;
      }
    } else field += char;
  }
  if (field || row.length) rows.push([...row, field]);
  const privateColumns = rows[0]?.map((value) => SECRET_FIELD.test(value)) ?? [];
  return rows.map((fields, index) => fields.map((value, column) =>
    JSON.stringify(index && privateColumns[column] ? REDACTED : value)).join(", ")).join("\n");
}

export function* extract(data: Buffer, name: string, filename?: string, skipped?: (name: string) => void,
  depth = 0, budget = { remaining: ZIP_EXPANDED }): Generator<{ title?: string; text: string }> {
  const ext = path.extname(name).toLowerCase();
  if (ext === ".docx" || ext === ".zip") {
    const wanted = (file: string) => ext === ".docx" ? file === "word/document.xml" : readableExtension.test(file) &&
      !(depth >= 1 && /\.zip$/i.test(file)) && !/(?:^|\/)(?:users|accounts|billing|subscriptions|\.env)\./i.test(file);
    for (const entry of zipFiles(data, wanted, budget)) {
      if (ext === ".docx") {
        const xml = textFor(entry.contents).replace(/<\/w:p>/g, "\n").replace(/<w:tab\s*\/>/g, "\t");
        const { document } = parseHTML(`<html><body>${xml.replace(/<[^>]*>/g, "")}</body></html>`);
        yield { text: document.body.textContent ?? "" };
      } else {
        try {
          for (const part of extract(entry.contents, entry.name, undefined, skipped, depth + 1, budget)) {
            yield { title: part.title ?? path.basename(entry.name), text: part.text };
          }
        } catch { skipped?.(path.basename(entry.name)); }
      }
    }
  } else if (ext === ".pdf") {
    const text = pdfText(data, filename);
    if (!text.trim()) throw badRequest("This PDF has no readable text. Add a text copy instead.");
    yield { text };
  } else if (ext === ".json") {
    yield* jsonText(textFor(data));
  } else if (ext === ".csv") {
    yield { text: csvText(textFor(data)) };
  } else if (/^\.html?$/.test(ext)) {
    const { document } = parseHTML(textFor(data));
    for (const node of document.querySelectorAll("script,style,template,nav")) node.remove();
    for (const node of document.querySelectorAll("br,p,li,h1,h2,h3,div")) node.append("\n");
    yield { title: document.title || undefined, text: document.body.textContent || document.textContent || "" };
  } else if (isReadable(name)) {
    const text = textFor(data);
    if (text.includes("\0")) throw badRequest("This file is not a text document");
    yield { text };
  } else {
    throw badRequest("Use a note, a spreadsheet saved as CSV, a PDF with text, or an export ZIP");
  }
}
