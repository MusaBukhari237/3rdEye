import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { testApp } from "./helpers.js";

it("moves folders, assets and real note links, then undoes the move", async () => {
  const { config, request, vault } = testApp();
  await request("POST", "/memory/folder", { path: "Données/Empty" });
  vault.write("Données/Café.md", "# Café\n[[../People]]");
  vault.write("People.md", "# People\n[Café](Donn%C3%A9es/Caf%C3%A9.md#today)\n`[[Données/Café]]`");
  const originalImage = path.join(config.vaultDir, "Données", "photo.dat");
  writeFileSync(originalImage, Buffer.from([0, 255, 1]));
  const moved = await request("POST", "/memory/move", { from: "Données", to: "Notes/日本語" });
  expect(moved.body).toMatchObject({ folder: { path: "Notes/日本語" }, activity_id: expect.any(String) });
  expect(vault.read("Notes/日本語/Café.md").content).toContain("[[../../People]]");
  expect(vault.read("People.md").content).toContain("[Café](./Notes/%E6%97%A5%E6%9C%AC%E8%AA%9E/Caf%C3%A9.md#today)");
  expect(vault.read("People.md").content).toContain("`[[Données/Café]]`");
  expect(vault.graph()).toMatchObject({ edges: [["Notes/日本語/Café.md", "People.md"], ["People.md", "Notes/日本語/Café.md"]],
    nodes: expect.arrayContaining([expect.objectContaining({ path: "Notes/日本語/Café.md", folder: "Notes/日本語", updated: expect.any(String) })]) });
  expect(vault.historyFor("Notes/日本語/Café.md").length).toBeGreaterThan(1);
  expect(existsSync(originalImage)).toBe(false);
  const restored = await request("POST", `/activity/${moved.body.activity_id}/undo`);
  expect(restored.body).toMatchObject({ actor: "me", can_undo: false });
  expect(vault.tree().map((node) => node.path)).toContain("Données/Empty");
  expect(existsSync(path.join(config.vaultDir, "Notes"))).toBe(false);
  expect(readFileSync(originalImage)).toEqual(Buffer.from([0, 255, 1]));
});

it("preserves owner edits and can undo copies and deletes", async () => {
  const { request, vault } = testApp();
  vault.write("Before/Task.md", "# Task");
  const copied = await request("POST", "/memory/copy", { from: "Before", to: "After" });
  expect(copied.body).toMatchObject({ activity_id: expect.any(String), folder: { path: "After" } });
  vault.write("After/New.md", "# My new note");
  expect((await request("POST", `/activity/${copied.body.activity_id}/undo`)).status).toBe(409);
  expect(vault.read("After/Task.md").content).toBe("# Task");
  const removed = await request("DELETE", "/memory/note?path=After/New.md");
  expect(removed.body).toMatchObject({ ok: true, activity_id: expect.any(String) });
  expect((await request("POST", `/activity/${copied.body.activity_id}/undo`)).status).toBe(200);
  const deleted = await request("DELETE", "/memory/folder?path=Before");
  expect(vault.tree()).toEqual([]);
  expect((await request("POST", `/activity/${deleted.body.activity_id}/undo`)).status).toBe(200);
  expect(vault.read("Before/Task.md").content).toBe("# Task");
  expect((await request("POST", "/memory/folder", { path: "CONIN$" })).status).toBe(400);
  expect((await request("POST", "/memory/move", { from: "Before", to: "Before/Within" })).status).toBe(400);
});
