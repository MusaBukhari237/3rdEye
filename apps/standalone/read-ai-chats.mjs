import { hostname } from "node:os";
import { ensureBundleLinks } from "./bundle-links.mjs";

try {
  // A remote-mode Windows app also needs these, even if it has never started its local server.
  await ensureBundleLinks("api-links.json");
  const { desktopSnapshot } = await import("./api/dist/desktop-reader.mjs");
  const [home, appData, local] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(desktopSnapshot(hostname(), { home, appData, local })));
} catch {
  console.error("Could not read the AI chats on this computer.");
  process.exitCode = 1;
}
