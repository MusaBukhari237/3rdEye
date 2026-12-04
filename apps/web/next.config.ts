import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // The contract package ships TypeScript source.
  transpilePackages: ["@thirdeye/contract"],
  // Monorepo: trace files from the repository root.
  outputFileTracingRoot: path.join(__dirname, "../.."),
  ...(process.env.THIRDEYE_BUILD_STANDALONE === "1" && {
    output: "standalone",
    distDir: ".next/standalone-build",
    typescript: { tsconfigPath: ".next/standalone-tsconfig.json" },
  }),
  eslint: { ignoreDuringBuilds: true },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }],
      },
    ];
  },
};

export default config;
