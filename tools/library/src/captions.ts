import { parseHTML } from "linkedom";

export function captionText(vtt: string): string {
  if (!/^\uFEFF?WEBVTT(?:[ \t\r\n]|$)/.test(vtt)) return "";
  const out: string[] = [];
  let previous = "";
  for (const block of vtt.split(/\r?\n[ \t]*\r?\n/).slice(1, 4000)) {
    const rows = block.split(/\r?\n/);
    const index = rows.findIndex((line) => /^(?:\d+:)?\d{2}:\d{2}\.\d{3}\s+-->/.test(line));
    if (index < 0) continue;
    const stamp = rows[index]!.split(".")[0];
    const text = parseHTML("<p>" + rows.slice(index + 1).join(" ") + "</p>").document.querySelector("p")?.textContent?.trim();
    if (text && text !== previous) out.push("[" + stamp + "] " + text);
    previous = text ?? "";
  }
  return out.join("\n").slice(0, 40_000);
}

