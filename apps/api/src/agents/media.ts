import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Model } from "@thirdeye/contract/agents";
import type { FileRef } from "@thirdeye/contract/chat";
import { AgentError, type AppContext } from "../context.js";
import { boundedText, request, type KeyAccount } from "../builtin/providers.js";
import { geminiContent } from "../builtin/runtime.js";
import { commandOutput } from "./process.js";

type Picture = { prompt: string; files?: FileRef[]; size?: "3:2" | "1:1" };
const modelId = (model: Model) => model.id.slice(model.connection_id.length + 1);

export class Media {
  constructor(private readonly ctx: AppContext, private readonly root: string) {}

  private file(id: string, limit = 14 * 1024 * 1024) {
    const ref = this.ctx.files.get(id);
    if (ref.size > limit) throw new AgentError("This attachment is too large. Choose a smaller file.");
    return { ref, data: this.ctx.files.read(id) };
  }

  private geminiFiles(files: FileRef[]) {
    let bytes = 0;
    return files.map(({ id }) => {
      const { ref, data } = this.file(id);
      bytes += data.length;
      if (bytes > 14 * 1024 * 1024) throw new AgentError("These attachments are too large together. Choose fewer files.");
      return { mimeType: ref.mime, data: data.toString("base64") };
    });
  }

  async hear(account: KeyAccount, model: Model, file: FileRef, question: string, signal: AbortSignal): Promise<string> {
    if (account.kind === "gemini") return this.see(account, model, [file], question, signal);
    if (account.kind !== "openai" && account.kind !== "openrouter") throw new AgentError("This account cannot transcribe recordings.");
    const { ref, data } = this.file(file.id, 24 * 1024 * 1024);
    const id = modelId(model);
    const body = new FormData();
    body.append("file", new Blob([Uint8Array.from(data)], { type: ref.mime }), ref.name);
    body.append("model", id);
    body.append("response_format", "json");
    body.append("prompt", question);
    const response = await request(account, "audio/transcriptions", signal, body);
    const value = JSON.parse(await boundedText(response, 2 * 1024 * 1024)) as { text?: string };
    if (typeof value.text !== "string" || !value.text.trim()) throw new AgentError("The model did not return a transcript.");
    return value.text;
  }

  async see(account: KeyAccount, model: Model, files: FileRef[], question: string, signal: AbortSignal): Promise<string> {
    const result = await geminiContent(account, modelId(model), question, this.geminiFiles(files), signal);
    const text = result.map((part) => part.text ?? "").join("").trim();
    if (!text) throw new AgentError("The model did not return a description.");
    return text;
  }

  async draw(account: KeyAccount, model: Model, input: Picture, signal: AbortSignal): Promise<FileRef> {
    const id = modelId(model);
    let image: string | undefined;
    const files = input.files ?? [];
    const size = input.size === "1:1" ? "1024x1024" : "1536x1024";
    if (account.kind === "gemini" && /^imagen/i.test(id)) {
      if (files.length) throw new AgentError("Pick an image model that can use your references.");
      const response = await request(account, "models/" + encodeURIComponent(id) + ":predict", signal,
        { instances: [{ prompt: input.prompt }], parameters: { sampleCount: 1, aspectRatio: input.size ?? "3:2" } }, { gemini: true });
      const value = JSON.parse(await boundedText(response, 24 * 1024 * 1024)) as { predictions?: { bytesBase64Encoded?: string }[] };
      image = value.predictions?.[0]?.bytesBase64Encoded;
    } else if (account.kind === "gemini") {
      const result = await geminiContent(account, id, input.prompt, this.geminiFiles(files), signal, true);
      image = result.find((part) => part.inlineData?.mimeType.startsWith("image/"))?.inlineData?.data;
    } else if (account.kind === "openrouter") {
      const response = await request(account, "chat/completions", signal, {
        model: id, modalities: ["image", "text"], stream: false, image_config: { aspect_ratio: input.size ?? "3:2" },
        messages: [{ role: "user", content: [{ type: "text", text: input.prompt }, ...this.geminiFiles(files).map(({ mimeType, data }) => ({
          type: "image_url", image_url: { url: "data:" + mimeType + ";base64," + data },
        }))] }],
      });
      const value = JSON.parse(await boundedText(response, 24 * 1024 * 1024)) as {
        choices?: { message?: { images?: { image_url?: { url?: string } }[] } }[];
      };
      const url = value.choices?.[0]?.message?.images?.[0]?.image_url?.url ?? "";
      image = /^data:image\/[\w+.-]+;base64,(.*)$/.exec(url)?.[1];
    } else {
      const gpt = /^gpt-image/.test(id);
      const imageSize = gpt ? size : input.size === "1:1" ? "1024x1024" : "1792x1024";
      let body: FormData | object = { model: id, prompt: input.prompt, n: 1, size: imageSize,
        ...(gpt ? { quality: "low" } : { response_format: "b64_json" }) };
      if (files.length) {
        const form = new FormData();
        for (const [key, value] of Object.entries(body)) form.append(key, String(value));
        if (files.length > 4) throw new AgentError("Choose up to four reference pictures.");
        for (const ref of files) {
          const saved = this.file(ref.id, 8 * 1024 * 1024);
          if (!saved.ref.mime.startsWith("image/")) throw new AgentError("References must be pictures.");
          form.append(gpt ? "image[]" : "image", new Blob([Uint8Array.from(saved.data)], { type: saved.ref.mime }), saved.ref.name);
        }
        body = form;
      }
      const response = await request(account, files.length ? "images/edits" : "images/generations", signal, body);
      const value = JSON.parse(await boundedText(response, 24 * 1024 * 1024)) as { data?: { b64_json?: string }[] };
      image = value.data?.[0]?.b64_json;
    }
    if (!image || !/^[a-z0-9+/=]+$/i.test(image)) throw new AgentError("The account did not send back a picture.");
    return this.savePicture(Buffer.from(image, "base64"), input.size, signal);
  }

  async savePicture(data: Buffer, size: Picture["size"], signal: AbortSignal): Promise<FileRef> {
    if (data.length > 20 * 1024 * 1024) throw new AgentError("The picture is too large to save.");
    const codec = data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "png_pipe" :
      data[0] === 0xff && data[1] === 0xd8 ? "jpeg_pipe" :
      data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP" ? "webp_pipe" : "";
    if (!codec) throw new AgentError("The account did not send a supported picture.");
    await mkdir(this.root, { recursive: true });
    const folder = await mkdtemp(path.join(this.root, ".image-"));
    try {
      const input = path.join(folder, "input");
      const output = path.join(folder, "output.webp");
      await writeFile(input, data, { mode: 0o600, flag: "wx" });
      const width = size === "1:1" ? 768 : 900;
      const height = size === "1:1" ? 768 : 600;
      const result = await commandOutput({ file: this.ctx.config.ffmpegPath, args: [
        "-nostdin", "-v", "error", "-protocol_whitelist", "file,pipe",
        "-f", codec, "-max_pixels", "12000000", "-i", input, "-map", "0:v:0", "-frames:v", "1",
        "-vf", "scale=" + width + ":" + height + ":force_original_aspect_ratio=increase,crop=" + width + ":" + height,
        "-c:v", "libwebp", "-quality", "76", output,
      ] }, signal);
      if (result.code) throw new AgentError("The picture could not be resized. Check that FFmpeg is available.");
      return await this.ctx.files.save({ data: await readFile(output), mime: "image/webp", name: "Picture.webp" });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}
