/** The `gemini_api` route: call Gemini directly with an API key instead of going through OpenCode. */
import { createPartFromUri, GoogleGenAI, type Part } from "@google/genai";

export type GeminiSource =
  | { kind: "youtube"; url: string }
  | { kind: "file"; path: string; mime: string }
  /** The prompt already contains the text. */
  | { kind: "text" };

export interface GeminiExtractor {
  extract(input: { model: string; prompt: string; source: GeminiSource }): Promise<string>;
}

const PROCESSING_TIMEOUT_MS = 15 * 60_000;
const REQUEST_TIMEOUT_MS = 20 * 60_000;

export function createGeminiExtractor(
  apiKey: string,
  options: { client?: Pick<GoogleGenAI, "files" | "models">; pollMs?: number } = {},
): GeminiExtractor {
  const client = options.client ?? new GoogleGenAI({ apiKey, httpOptions: { timeout: REQUEST_TIMEOUT_MS } });

  return {
    async extract({ model, prompt, source }) {
      let uploaded: string | undefined;
      try {
        const parts: Part[] = [];
        if (source.kind === "youtube") parts.push({ fileData: { fileUri: source.url } });
        if (source.kind === "file") {
          let file = await client.files.upload({ file: source.path, config: { mimeType: source.mime } });
          uploaded = file.name;
          const deadline = Date.now() + PROCESSING_TIMEOUT_MS;
          while (file.state === "PROCESSING") {
            if (Date.now() > deadline) throw new Error("Gemini did not finish processing the upload");
            await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 3_000));
            file = await client.files.get({ name: file.name! });
          }
          if (file.state === "FAILED" || !file.uri) throw new Error("Gemini could not process the uploaded file");
          parts.push(createPartFromUri(file.uri, file.mimeType ?? source.mime));
        }
        parts.push({ text: prompt });
        const response = await client.models.generateContent({
          model,
          contents: [{ role: "user", parts }],
          config: { responseMimeType: "application/json" },
        });
        return response.text ?? "";
      } finally {
        // Uploads expire on their own after two days; deleting sooner keeps the quota free.
        if (uploaded) await client.files.delete({ name: uploaded }).catch(() => {});
      }
    },
  };
}
