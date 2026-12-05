import { execFile } from "node:child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { badRequest, HttpError } from "../errors.js";

const run = promisify(execFile);
const maxSeconds = 180;
const rate = 16_000;
const textCopy = "This computer could not turn the recording into words privately. Add its transcript or paste the words.";
const localSpeech = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$recognizer = [System.Speech.Recognition.SpeechRecognitionEngine]::new()
try {
  $recognizer.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
  $recognizer.SetInputToWaveFile($env:THIRDEYE_IMPORT_WAVE)
  Register-ObjectEvent $recognizer SpeechRecognized -SourceIdentifier Words | Out-Null
  Register-ObjectEvent $recognizer RecognizeCompleted -SourceIdentifier Done | Out-Null
  $recognizer.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
  do {
    $event = Wait-Event -Timeout 80
    if ($null -eq $event) { throw 'Recognition timed out' }
    Remove-Event -EventIdentifier $event.EventIdentifier
    if ($event.SourceIdentifier -eq 'Words') { [Console]::WriteLine($event.SourceEventArgs.Result.Text) }
    elseif ($event.SourceEventArgs.Error) { throw $event.SourceEventArgs.Error }
  } until ($event.SourceIdentifier -eq 'Done')
} finally {
  foreach ($id in @('Words', 'Done')) {
    Unregister-Event -SourceIdentifier $id -ErrorAction SilentlyContinue
  }
  $recognizer.Dispose()
}
`;

/** Read owner recordings locally so their words can be screened before they reach the work model. */
export async function recordingText(filename: string, mime: string, ffmpeg: string, signal: AbortSignal) {
  const format = ({
    "audio/webm": "matroska", "audio/ogg": "ogg", "audio/mp4": "mov",
    "audio/x-m4a": "mov", "audio/mpeg": "mp3", "audio/wav": "wav",
    "audio/x-wav": "wav", "audio/flac": "flac",
  } as Record<string, string>)[mime];
  const model = process.env.THIRDEYE_WHISPER_MODEL?.trim();
  const useWhisper = !!model && path.isAbsolute(model) && (await stat(model).catch(() => undefined))?.isFile();
  if (!format) throw badRequest("Add a WebM, MP4, Ogg, MP3, FLAC or WAV recording, or paste its words.");
  if (!useWhisper && process.platform !== "win32") throw badRequest(textCopy);
  signal.throwIfAborted();
  const dir = await mkdtemp(path.join(tmpdir(), "thirdeye-import-voice-"));
  const wave = path.join(dir, "speech.wav");
  try {
    await run(ffmpeg, ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", format, "-i", filename,
      "-t", String(maxSeconds + 1), "-vn", "-threads", "1", "-ac", "1", "-ar", String(rate), "-c:a", "pcm_s16le", wave],
      { signal, timeout: 20_000, windowsHide: true, maxBuffer: 32_000 });
    if ((await stat(wave)).size > maxSeconds * rate * 2 + 4_096) {
      throw badRequest("That recording is over three minutes. Import shorter recordings or add a transcript.");
    }
    let text: string;
    if (useWhisper) {
      const { stdout } = await run(process.env.THIRDEYE_WHISPER_CLI?.trim() || "whisper-cli",
        ["-m", model!, "-f", wave, "-l", "auto", "-t", "2", "-nt", "-np"],
        { signal, timeout: 120_000, windowsHide: true, maxBuffer: 128_000 });
      text = stdout;
    } else {
      const script = Buffer.from(localSpeech, "utf16le").toString("base64");
      const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", script], {
        signal, timeout: 90_000, windowsHide: true, maxBuffer: 128_000,
        env: { ...process.env, THIRDEYE_IMPORT_WAVE: wave },
      });
      text = stdout;
    }
    signal.throwIfAborted();
    if (!text.trim()) throw badRequest("No words could be read from that recording. Add a clearer recording or paste its words.");
    return text;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof HttpError) throw error;
    throw badRequest(textCopy);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
