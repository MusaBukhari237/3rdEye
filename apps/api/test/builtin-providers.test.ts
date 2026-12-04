import { describe, expect, it } from "vitest";
import { apiBaseUrl, pickModel } from "../src/builtin/providers.js";

describe("choosing a model for a newly connected provider", () => {
  it("takes the newest everyday model and never one that can't chat", () => {
    expect(pickModel("openai", ["text-embedding-3-large", "gpt-5.4", "gpt-6-luna", "gpt-6.1-terra", "gpt-6-terra", "whisper-1"])).toBe("gpt-6.1-terra");
    expect(pickModel("openai", ["dall-e-3", "gpt-5.4", "gpt-5.10"])).toBe("gpt-5.10");
    expect(pickModel("google", ["models/text-embedding-004", "models/gemini-3.5-flash-lite", "models/gemini-3.5-flash"])).toBe("models/gemini-3.5-flash");
    expect(pickModel("openrouter", ["a/b", "openai/gpt-6-luna"])).toBe("openai/gpt-6-luna");
    expect(pickModel("ollama", ["nomic-embed-text:latest", "qwen4:8b"])).toBe("qwen4:8b");
    expect(pickModel("ollama", ["nomic-embed-text:latest"])).toBeUndefined();
  });

  it("finds the API under a plain server address", () => {
    expect(apiBaseUrl("http://localhost:11434")).toBe("http://localhost:11434/v1");
    expect(apiBaseUrl("http://localhost:11434/")).toBe("http://localhost:11434/v1");
    expect(apiBaseUrl("https://example.com/openai/v1/")).toBe("https://example.com/openai/v1");
  });
});
