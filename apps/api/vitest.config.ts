import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    env: { DEFAULT_TIMEZONE: "Asia/Karachi" },
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 20_000,
  },
});
