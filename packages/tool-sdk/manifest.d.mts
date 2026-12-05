import type { ToolManifest } from "@thirdeye/contract/tools";

export function readManifest(value: unknown): ToolManifest;
export function isToolPath(value: string): boolean;
