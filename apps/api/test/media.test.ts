import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, stat, writeFile, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMediaTools, mediaMime, removeMedia, ytDlpArgs, type Run } from "../src/library/media.js";

let dir: string;
beforeEach(async () => (dir = await mkdtemp(path.join(tmpdir(), "thirdeye-media-"))));
afterEach(async () => rm(dir, { recursive: true, force: true }));

const paths = { ytDlpPath: "yt-dlp", ffmpegPath: "ffmpeg", ffprobePath: "ffprobe" };

describe("yt-dlp", () => {
  it("never lets a link be read as an option", () => {
    const args = ytDlpArgs("--exec=rm", "/data/media/x.%(ext)s");
    expect(args.slice(-2)).toEqual(["--", "--exec=rm"]);
    expect(args).not.toContain("--cookies");
    expect(args).toContain("--no-simulate");
  });

  it("writes cookies to a temporary file, removes it, and reuses a finished download", async () => {
    let runs = 0;
    let cookies = "";
    const run: Run = async (_command, args) => {
      runs++;
      cookies = await readFile(args[args.indexOf("--cookies") + 1]!, "utf8");
      const file = path.join(dir, "item.mp4");
      await writeFile(file, "video");
      return `${JSON.stringify({ filepath: file, title: "T", uploader: null, description: "D" })}\n`;
    };
    const tools = createMediaTools({ ...paths, run });
    const first = await tools.download("https://x.test/v", { dir, id: "item", cookies: "a\tb" });
    expect(first).toEqual({ path: path.join(dir, "item.mp4"), title: "T", uploader: "", description: "D" });
    expect(cookies).toBe("a\tb\n");
    expect((await readdir(dir)).sort()).toEqual(["item.json", "item.mp4"]);
    expect(await tools.download("https://x.test/v", { dir, id: "item" })).toEqual(first);
    expect(runs).toBe(1);
  });

  it("explains an empty result and removes the cookies even on failure", async () => {
    const tools = createMediaTools({ ...paths, run: async () => "" });
    await expect(tools.download("https://x.test/v", { dir, id: "i", cookies: "c" })).rejects.toThrow(
      "Nothing was downloaded",
    );
    expect(await readdir(dir)).toEqual([]);
  });

  it("says when the program is missing", async () => {
    const tools = createMediaTools({ ...paths, ytDlpPath: "definitely-not-installed-yt-dlp" });
    await expect(tools.download("https://x.test/v", { dir, id: "i" })).rejects.toThrow("is not installed");
  });

  it("removes only the item's own files", async () => {
    for (const name of ["a.mp4", "a.small.mp4", "a.json", "ab.mp4"]) await writeFile(path.join(dir, name), "x");
    await removeMedia(dir, "a");
    expect(await readdir(dir)).toEqual(["ab.mp4"]);
    await removeMedia(path.join(dir, "missing"), "a");
  });
});

describe("mime types", () => {
  it("knows what the models accept", () => {
    expect(mediaMime("a.MP4")).toBe("video/mp4");
    expect(mediaMime("a.m4a")).toBe("audio/mp4");
    expect(mediaMime("a.mkv")).toBeNull();
  });
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

describe.skipIf(!hasFfmpeg)("re-encoding with the real ffmpeg", () => {
  const generate = (file: string, args: string[]) =>
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, file]);
  const video = (file: string, size: string, seconds: number) =>
    generate(file, [
      "-f", "lavfi", "-i", `testsrc2=size=${size}:rate=30:duration=${seconds}`,
      "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
      "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "6M", "-c:a", "aac", "-shortest",
    ]);
  const dimensions = (file: string) =>
    JSON.parse(
      execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", file]).toString(),
    ).streams[0] as { width: number; height: number } | undefined;

  it("leaves a small supported file alone", async () => {
    const file = path.join(dir, "s.mp4");
    video(file, "320x240", 1);
    expect(await createMediaTools(paths).fit(file)).toEqual({ path: file, mime: "video/mp4" });
  });

  it.each([
    ["1280x720", { width: 854, height: 480 }],
    ["720x1280", { width: 480, height: 854 }],
  ])("shrinks a large %s video to 480p", async (size, expected) => {
    const file = path.join(dir, "big.mp4");
    video(file, size, 4);
    const max = 1_500_000;
    expect((await stat(file)).size).toBeGreaterThan(max);
    const out = await createMediaTools(paths).fit(file, max);
    expect(out.mime).toBe("video/mp4");
    expect((await stat(out.path)).size).toBeLessThanOrEqual(max);
    expect(dimensions(out.path)).toEqual(expected);
  });

  it("falls back to mono audio when video cannot fit", async () => {
    const file = path.join(dir, "long.mp4");
    video(file, "1280x720", 30);
    const max = 150_000; // 30 s leaves about 37 kbit/s: too little for pictures
    const out = await createMediaTools(paths).fit(file, max);
    expect(out.mime).toBe("audio/mp4");
    expect((await stat(out.path)).size).toBeLessThanOrEqual(max);
    expect(existsSync(path.join(dir, "long.encoding.mp4"))).toBe(false);
  });

  it("converts a format the models do not accept", async () => {
    const file = path.join(dir, "clip.mkv");
    video(file, "320x240", 1);
    const out = await createMediaTools(paths).fit(file);
    expect(out.mime).toBe("video/mp4");
  });

  it("shrinks audio", async () => {
    const file = path.join(dir, "talk.wav");
    generate(file, ["-f", "lavfi", "-i", "sine=frequency=300:duration=20", "-ar", "44100"]);
    const out = await createMediaTools(paths).fit(file, 200_000);
    expect(out.mime).toBe("audio/mp4");
    expect((await stat(out.path)).size).toBeLessThanOrEqual(200_000);
  });

  it("refuses a recording that cannot fit at all", async () => {
    const file = path.join(dir, "huge.wav");
    generate(file, ["-f", "lavfi", "-i", "sine=duration=20"]);
    await expect(createMediaTools(paths).fit(file, 10_000)).rejects.toThrow("too long");
  });
});
