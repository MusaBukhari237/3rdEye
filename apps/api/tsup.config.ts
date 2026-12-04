import { cpSync, lstatSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "tsup";

const seed = path.resolve("../../vault");

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  outDir: "dist",
  sourcemap: true,
  clean: true,
  // Types-only workspace package: inline it so the built server never imports TypeScript source.
  noExternal: ["@thirdeye/contract"],
  onSuccess: async () => {
    cpSync(seed, "dist/vault-seed", {
      recursive: true,
      filter: (file) => {
        const name = path.basename(file);
        const stat = lstatSync(file);
        if (stat.isSymbolicLink() || name === "node_modules" || (name.startsWith(".") && name !== ".opencode")) return false;
        return stat.isDirectory() || name === "opencode.json" || name.endsWith(".md");
      },
    });
  },
});
