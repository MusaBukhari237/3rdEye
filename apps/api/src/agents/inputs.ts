import { z } from "zod";

export const modelId = z.string().max(360).regex(/^[a-z][a-z0-9-]*\/[^\s\p{Cc}]+$/u, "Pick a model");
export const modelChoice = z.union([z.literal(""), z.literal("off"), modelId]);
export const effort = z.string().max(40).regex(/^[^\p{Cc}]*$/u);
