import type { Platform } from "@thirdeye/contract";

const hosts: Partial<Record<Platform, string[]>> = {
  youtube: ["youtube.com", "youtu.be", "youtube-nocookie.com"],
  instagram: ["instagram.com", "instagr.am"],
  tiktok: ["tiktok.com"],
  // Other places where the content is a video or audio, so it needs yt-dlp.
  other: [
    "twitter.com",
    "x.com",
    "facebook.com",
    "fb.watch",
    "vimeo.com",
    "twitch.tv",
    "dailymotion.com",
    "dai.ly",
    "soundcloud.com",
    "loom.com",
    "streamable.com",
  ],
};

const MEDIA_FILE = /\.(mp4|m4v|mov|webm|mkv|mp3|m4a|aac|wav|ogg|oga|opus|flac)$/i;

export function detectPlatform(url: string): Platform {
  const { hostname, pathname } = new URL(url);
  const host = hostname.toLowerCase().replace(/\.$/, "");
  for (const [platform, domains] of Object.entries(hosts) as [Platform, string[]][]) {
    if (domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) return platform;
  }
  if (/\.pdf$/i.test(pathname)) return "pdf";
  if (MEDIA_FILE.test(pathname)) return "other";
  return "web";
}
