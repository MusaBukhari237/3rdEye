/** Downloading with yt-dlp and shrinking with ffmpeg. */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

/** Largest file handed to the model; bigger ones are re-encoded. */
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
const MAX_DOWNLOAD = "1G";
const DOWNLOAD_TIMEOUT_MS = 20 * 60_000;
const ENCODE_TIMEOUT_MS = 30 * 60_000;

const MIME: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/ogg",
  flac: "audio/flac",
};

/** The mime type of a media file the models accept, or null when it has to be converted first. */
export const mediaMime = (file: string): string | null => MIME[path.extname(file).slice(1).toLowerCase()] ?? null;

export interface MediaFile {
  path: string;
  mime: string;
}

export interface Download {
  path: string;
  title: string;
  uploader: string;
  description: string;
}

export interface Captions {
  text: string;
  title: string;
  uploader: string;
  description: string;
}

/** Turn a WebVTT file into "[mm:ss] words" lines, one per ~20 s, without the repeats auto-captions have. */
export function vttToText(vtt: string): string {
  const out: string[] = [];
  let bucketStart = -1;
  let bucket: string[] = [];
  let last = "";
  let cueStart = 0;
  const flush = () => {
    if (bucket.length) {
      const m = Math.floor(bucketStart / 60), s = Math.floor(bucketStart % 60);
      out.push(`[${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}] ${bucket.join(" ")}`);
    }
    bucket = [];
  };
  for (const raw of vtt.split(/\r?\n/)) {
    const line = raw.trim();
    const time = line.match(/^(\d+:)?(\d{1,2}):(\d{2})[.,]\d{3}\s+-->/);
    if (time) {
      cueStart = (time[1] ? Number(time[1].slice(0, -1)) * 3600 : 0) + Number(time[2]) * 60 + Number(time[3]);
      continue;
    }
    if (!line || line === "WEBVTT" || /^(Kind|Language|NOTE|STYLE)\b/.test(line) || /^\d+$/.test(line)) continue;
    const text = line.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
    if (!text || text === last) continue;
    last = text;
    if (bucketStart < 0 || cueStart - bucketStart >= 20) {
      flush();
      bucketStart = cueStart;
    }
    bucket.push(text);
  }
  flush();
  return out.join("\n");
}

export interface MediaTools {
  /** Subtitles (or auto-captions) plus title/description, without downloading the video. null if there are none. */
  captions(url: string, options: { dir: string; id: string; cookies?: string }): Promise<Captions | null>;
  /** Download a video or audio page to `<dir>/<id>.<ext>` (reusing a finished earlier download). */
  download(url: string, options: { dir: string; id: string; cookies?: string }): Promise<Download>;
  /** Return a file the models accept and no larger than `maxBytes`, re-encoding if needed. */
  fit(file: string, maxBytes?: number): Promise<MediaFile>;
}

export type Run = (command: string, args: string[], timeoutMs: number) => Promise<string>;

/** Run a program without a shell; resolve with stdout, reject with the end of stderr. */
export const run: Run = (command, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => (stdout = (stdout + chunk).slice(-1_000_000)));
    child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-4_000)));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(
        (error as NodeJS.ErrnoException).code === "ENOENT"
          ? new Error(`${command} is not installed`)
          : error,
      );
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) return resolve(stdout);
      const reason = signal ? "timed out" : `exited with code ${code}`;
      const detail = stderr.trim().split("\n").slice(-4).join("\n");
      reject(new Error(`${path.basename(command)} ${reason}${detail ? `: ${detail}` : ""}`));
    });
  });

export function ytDlpArgs(url: string, outputTemplate: string, cookiesFile?: string): string[] {
  return [
    "--ignore-config",
    "--no-playlist",
    // A post with several videos is treated as a playlist by some sites: take the first.
    "--playlist-items",
    "1",
    "--no-progress",
    "--quiet",
    "--socket-timeout",
    "30",
    "--retries",
    "3",
    "--max-filesize",
    MAX_DOWNLOAD,
    // Best picture and sound, preferring about 480p so there is less to download and re-encode.
    "--format",
    "bv*+ba/b",
    "--format-sort",
    "res:480",
    "--merge-output-format",
    "mp4",
    "--output",
    outputTemplate,
    "--print",
    "after_move:%(.{filepath,title,uploader,description})j",
    "--no-simulate",
    ...(cookiesFile ? ["--cookies", cookiesFile] : []),
    "--",
    url,
  ];
}

interface Probe {
  duration: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

export function createMediaTools(options: {
  ytDlpPath: string;
  ffmpegPath: string;
  ffprobePath: string;
  run?: Run;
}): MediaTools {
  const exec = options.run ?? run;

  async function probe(file: string): Promise<Probe> {
    const out = await exec(
      options.ffprobePath,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file],
      60_000,
    );
    const data = JSON.parse(out) as {
      format?: { duration?: string };
      streams?: { codec_type?: string; disposition?: { attached_pic?: number } }[];
    };
    const streams = data.streams ?? [];
    return {
      duration: Number(data.format?.duration ?? 0),
      // Cover art in an audio file is a "video" stream we do not care about.
      hasVideo: streams.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic),
      hasAudio: streams.some((s) => s.codec_type === "audio"),
    };
  }

  const encode = (input: string, output: string, args: string[]) =>
    exec(
      options.ffmpegPath,
      ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-i", input, ...args, output],
      ENCODE_TIMEOUT_MS,
    );

  /** Scale so the shorter side is at most `size`, keeping even dimensions. */
  const scale = (size: number) =>
    `scale=w='if(gt(iw,ih),-2,trunc(min(${size},iw)/2)*2)':h='if(gt(iw,ih),trunc(min(${size},ih)/2)*2,-2)'`;

  return {
    async captions(url, { dir, id, cookies }) {
      await mkdir(dir, { recursive: true });
      let cookiesFile: string | undefined;
      try {
        if (cookies?.trim()) {
          cookiesFile = path.join(dir, `${id}.cookies.txt`);
          await writeFile(cookiesFile, cookies.endsWith("\n") ? cookies : `${cookies}\n`, { mode: 0o600 });
        }
        const out = await exec(
          options.ytDlpPath,
          [
            "--ignore-config", "--no-playlist", "--playlist-items", "1", "--no-progress", "--quiet",
            "--socket-timeout", "30", "--skip-download", "--no-simulate",
            "--write-subs", "--write-auto-subs", "--sub-format", "vtt",
            "--sub-langs", "en.*,en,ur.*,hi.*",
            "--output", path.join(dir, `${id}.subs.%(ext)s`),
            "--print", "%(.{title,uploader,description})j",
            ...(cookiesFile ? ["--cookies", cookiesFile] : []),
            "--", url,
          ],
          5 * 60_000,
        );
        const line = out.trim().split("\n").findLast((l) => l.startsWith("{"));
        const info = (line ? JSON.parse(line) : {}) as Record<string, string | null>;
        const files = (await readdir(dir)).filter((n) => n.startsWith(`${id}.subs.`) && n.endsWith(".vtt"));
        // Prefer manual English, then any English, then whatever exists.
        files.sort((a, b) => rank(a) - rank(b));
        let text = "";
        for (const name of files) {
          text = vttToText(await readFile(path.join(dir, name), "utf8"));
          if (text.length > 50) break;
        }
        const description = info.description ?? "";
        if (!text && description.length < 200) return null;
        return { text, title: info.title ?? "", uploader: info.uploader ?? "", description };
      } finally {
        if (cookiesFile) await rm(cookiesFile, { force: true });
      }

      function rank(name: string): number {
        if (/\.en\.vtt$/.test(name)) return 0;
        if (/\.en[-.]/.test(name) && !/orig/.test(name)) return 1;
        if (/\.en/.test(name)) return 2;
        return 3;
      }
    },

    async download(url, { dir, id, cookies }) {
      await mkdir(dir, { recursive: true });
      const marker = path.join(dir, `${id}.json`);
      if (existsSync(marker)) {
        const saved = JSON.parse(await readFile(marker, "utf8")) as Download;
        if (existsSync(saved.path)) return saved;
      }
      let cookiesFile: string | undefined;
      try {
        if (cookies?.trim()) {
          cookiesFile = path.join(dir, `${id}.cookies.txt`);
          await writeFile(cookiesFile, cookies.endsWith("\n") ? cookies : `${cookies}\n`, { mode: 0o600 });
        }
        const out = await exec(
          options.ytDlpPath,
          ytDlpArgs(url, path.join(dir, `${id}.%(ext)s`), cookiesFile),
          DOWNLOAD_TIMEOUT_MS,
        );
        const line = out.trim().split("\n").findLast((l) => l.startsWith("{"));
        if (!line) throw new Error(`Nothing was downloaded (no video found, or it is over ${MAX_DOWNLOAD})`);
        const info = JSON.parse(line) as Record<string, string | null>;
        const result: Download = {
          path: info.filepath!,
          title: info.title ?? "",
          uploader: info.uploader ?? "",
          description: info.description ?? "",
        };
        await writeFile(marker, JSON.stringify(result));
        return result;
      } finally {
        if (cookiesFile) await rm(cookiesFile, { force: true });
      }
    },

    async fit(file, maxBytes = MAX_MEDIA_BYTES) {
      const mime = mediaMime(file);
      if (mime && (await stat(file)).size <= maxBytes) return { path: file, mime };

      const info = await probe(file);
      if (!info.hasVideo && !info.hasAudio) throw new Error("The download contains no video or audio");
      const base = file.slice(0, file.length - path.extname(file).length);
      const finish = async (temp: string, extension: string): Promise<MediaFile | null> => {
        if ((await stat(temp)).size > maxBytes) {
          await rm(temp, { force: true });
          return null;
        }
        const target = `${base}.small.${extension}`;
        await rename(temp, target);
        return { path: target, mime: MIME[extension]! };
      };
      // Bits per second that fit in the limit, with room for container overhead.
      const budget = info.duration > 0 ? Math.floor((maxBytes * 8 * 0.92) / info.duration / 1000) : 0;

      if (info.hasVideo) {
        const temp = `${base}.encoding.mp4`;
        const common = ["-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "1", "-movflags", "+faststart"];
        await encode(file, temp, ["-vf", scale(480), "-crf", "30", "-b:a", "64k", ...common]);
        const first = await finish(temp, "mp4");
        if (first) return first;

        const videoKbps = budget - 48;
        if (videoKbps >= 80) {
          await encode(file, temp, [
            "-vf", `${scale(360)},fps=15`,
            "-b:v", `${videoKbps}k`, "-maxrate", `${videoKbps}k`, "-bufsize", `${videoKbps * 2}k`,
            "-b:a", "48k",
            ...common,
          ]);
          const second = await finish(temp, "mp4");
          if (second) return second;
        }
        if (!info.hasAudio) throw new Error("The video is too long to fit in the size limit");
      }

      // Audio only: for long talks the words are what matters.
      const audioKbps = Math.min(64, budget || 32);
      if (audioKbps < 12) throw new Error("The recording is too long to fit in the size limit");
      const temp = `${base}.encoding.m4a`;
      await encode(file, temp, ["-vn", "-c:a", "aac", "-ac", "1", "-ar", "16000", "-b:a", `${audioKbps}k`]);
      const audio = await finish(temp, "m4a");
      if (!audio) throw new Error("The recording is too long to fit in the size limit");
      return audio;
    },
  };
}

/** Delete every file belonging to an item (download, re-encode, marker). */
export async function removeMedia(dir: string, id: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  await Promise.all(
    names.filter((name) => name.startsWith(`${id}.`)).map((name) => rm(path.join(dir, name), { force: true })),
  );
}
