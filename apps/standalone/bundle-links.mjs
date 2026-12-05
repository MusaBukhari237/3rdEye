import { mkdir, readFile, symlink } from "node:fs/promises";
import path from "node:path";

export async function ensureBundleLinks(...manifests) {
  if (process.platform !== "win32") return;
  for (const manifest of manifests) {
    const entries = JSON.parse(await readFile(path.join(import.meta.dirname, manifest), "utf8"));
    for (const [file, target] of entries) {
      const link = path.join(import.meta.dirname, file);
      // Installers leave out folders that are empty until this link exists.
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(path.join(import.meta.dirname, target), link, "junction")
        .catch((error) => { if (error.code !== "EEXIST") throw error; });
    }
  }
}
