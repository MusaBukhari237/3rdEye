import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { recordingText } from "../src/importer/recording.js";
import { tempDir } from "./helpers.js";

const { command } = vi.hoisted(() => ({ command: vi.fn<(file: string, args: string[]) => Promise<{ stdout: string }>>() }));
vi.mock("node:child_process", async (load) => ({
  ...await load<typeof import("node:child_process")>(),
  execFile: Object.assign(() => {}, { [Symbol.for("nodejs.util.promisify.custom")]: command }),
}));

it("keeps recording recognition local and removes conversions on success or failure", async () => {
  const dir = tempDir();
  const model = path.join(dir, "fixture-model");
  const audio = path.join(dir, "fixture-upload");
  writeFileSync(model, "fixture model path");
  writeFileSync(audio, "opaque test attachment");
  vi.stubEnv("THIRDEYE_WHISPER_MODEL", model);
  vi.stubEnv("THIRDEYE_WHISPER_CLI", "fixture-recognizer");
  let wave = "";
  command.mockImplementation(async (file, args) => {
    if (file === "fixture-converter") {
      wave = args.at(-1)!;
      writeFileSync(wave, "opaque conversion");
      return { stdout: "" };
    }
    expect(file).toBe("fixture-recognizer");
    expect(args).toEqual(["-m", model, "-f", wave, "-l", "auto", "-t", "2", "-nt", "-np"]);
    return { stdout: "The beacon uses a paper log." };
  });
  try {
    const signal = new AbortController().signal;
    await expect(recordingText(audio, "audio/webm", "fixture-converter", signal)).resolves.toBe("The beacon uses a paper log.");
    expect(existsSync(wave)).toBe(false);
    command.mockImplementationOnce(async (_file, args) => {
      wave = args.at(-1)!;
      throw new Error("Child output should never reach the owner");
    });
    await expect(recordingText(audio, "audio/webm", "fixture-converter", signal)).rejects.toThrow("Add its transcript");
    expect(existsSync(path.dirname(wave))).toBe(false);
    expect(command).toHaveBeenCalledTimes(3);
  } finally { vi.unstubAllEnvs(); }
});
