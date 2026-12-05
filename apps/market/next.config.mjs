export default {
  serverExternalPackages: ["better-sqlite3"],
  experimental: { cpus: 1, externalDir: true },
  // The API's own code is shared, and it imports TypeScript with .js names.
  webpack(config) {
    config.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
};
