import { parseHTML } from "linkedom";
import type { FetchedPage } from "./web.ts";

interface Track { baseUrl: string; languageCode: string; kind?: string }
interface Player {
  playabilityStatus?: { status?: string; reason?: string };
  videoDetails?: { title?: string; author?: string; shortDescription?: string; lengthSeconds?: string };
  captions?: { playerCaptionsTracklistRenderer?: { captionTracks?: Track[] } };
}

export const videoId = (url: URL) =>
  /^[\w-]{11}$/.exec(url.hostname === "youtu.be" ? url.pathname.slice(1) : url.searchParams.get("v") ?? /^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(url.pathname)?.[1] ?? "")?.[0];

/** The language people speak in the video. The automatic captions are always in it; written ones are better when they are there too. */
export function bestTrack(tracks: Track[]): Track | undefined {
  const spoken = tracks.find((track) => track.kind === "asr");
  const written = tracks.filter((track) => track.kind !== "asr");
  return written.find((track) => track.languageCode.split("-")[0] === spoken?.languageCode.split("-")[0]) ?? spoken
    ?? written.find((track) => track.languageCode.startsWith("en")) ?? written[0];
}

export function transcript(xml: string): string {
  const { document } = parseHTML(`<main>${xml.replace(/^<\?xml[^>]*>/, "")}</main>`);
  const lines: string[] = [];
  let minute = -1;
  for (const node of document.querySelectorAll("text, p")) {
    const start = Number(node.getAttribute("start") ?? Number(node.getAttribute("t")) / 1000);
    const words = parseHTML(`<i>${node.textContent ?? ""}</i>`).document.querySelector("i")?.textContent?.replace(/\s+/g, " ").trim();
    if (!words) continue;
    if (Math.floor(start / 60) !== minute) {
      minute = Math.floor(start / 60);
      lines.push(`\n[${minute}:00]`);
    }
    lines.push(words);
  }
  return lines.join(" ").trim();
}

/** Title, maker and every word of a video, from the same place the phone app gets them. No key, no account. */
export async function readVideo(id: string, request: (url: string, post?: string) => Promise<FetchedPage>) {
  const page = await request("https://www.youtube.com/youtubei/v1/player", JSON.stringify({
    context: { client: { clientName: "ANDROID", clientVersion: "20.10.38", hl: "en" } }, videoId: id,
  }));
  const player = JSON.parse(page.body.toString()) as Player;
  const { title = "", author = "", shortDescription = "" } = player.videoDetails ?? {};
  if (!title) return null;
  const track = bestTrack(player.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []);
  const url = track && new URL(track.baseUrl);
  const text = url && /(^|\.)youtube\.com$/.test(url.hostname) ? transcript((await request(url.href.replace(/&fmt=\w+/, ""))).body.toString()) : "";
  return text
    ? { title, author, text, coverage: "captions" as const, limitation: "Read from the captions. What is only shown on screen isn't in here." }
    : { title, author, text: shortDescription, coverage: "metadata" as const, limitation: "This video has no captions, so only its description was read." };
}
