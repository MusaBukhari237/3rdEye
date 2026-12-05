import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it } from "vitest";
import { MemoryVault } from "../src/memory/vault.js";

let dir: string;
let root: string;
let vault: MemoryVault;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "thirdeye-vault-"));
  root = path.join(dir, "vault");
  vault = new MemoryVault(root, path.join(dir, "data"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const seed = fileURLToPath(new URL("../../../vault/", import.meta.url));

it("copies the starter into an empty vault and keeps subsequent edits", () => {
  expect(vault.seed(seed)).toBe(true);
  expect(vault.read("10-me/profile.md").title).toBe("Profile");
  expect(existsSync(path.join(root, ".opencode"))).toBe(false);
  expect(readFileSync(path.join(root, "AGENTS.md"), "utf8")).toContain("Rules for the 3rdEye agent");
  const edited = Buffer.from("# Profile\r\nLocal edit\r\n");
  writeFileSync(path.join(root, "10-me/profile.md"), edited);
  expect(vault.seed(seed)).toBe(false);
  expect(readFileSync(path.join(root, "10-me/profile.md"))).toEqual(edited);
});

it("leaves a nonempty vault with no agent guidance untouched", () => {
  mkdirSync(root);
  const personal = Buffer.from("# Private\r\nA pre-existing note\r\n");
  writeFileSync(path.join(root, "Personal.md"), personal);
  expect(vault.seed(seed)).toBe(false);
  expect(readdirSync(root)).toEqual(["Personal.md"]);
  expect(readFileSync(path.join(root, "Personal.md"))).toEqual(personal);
});

it("tracks a synced atomic rename while keeping Syncthing metadata and conflict copies out of Memory", () => {
  const original = vault.write("Synced.md", "# First version").note;
  const temporary = path.join(root, ".syncthing.Synced.md.tmp");
  const conflict = "Synced.sync-conflict-20261204-171500-ABCDEF2.md";
  writeFileSync(temporary, "# Update from peer");
  writeFileSync(path.join(root, conflict), "# Conflicting private draft");
  writeFileSync(path.join(root, ".stignore"), "example");
  mkdirSync(path.join(root, ".stfolder"));
  expect(vault.tree().map(({ path }) => path)).toEqual(["Synced.md"]);
  renameSync(temporary, path.join(root, original.path));
  vault.syncExternal();
  expect(vault.read(original.path).content).toBe("# Update from peer");
  expect(vault.historyFor(original.path).map(({ author }) => author)).toEqual(["external", "me"]);
  expect(vault.search("private draft")).toEqual([]);
  expect(() => vault.read(conflict)).toThrow("vault-relative Markdown path");
  expect(() => vault.write(conflict, "Do not overwrite")).toThrow("vault-relative Markdown path");
  expect(readFileSync(path.join(root, conflict), "utf8")).toBe("# Conflicting private draft");
});

it("writes with hashes and history authors, tracks direct edits, and restores without changing old revisions", () => {
  const first = vault.write("20-brain/Plan.md", "# First\nHad lunch", undefined, "hq").note;
  expect(first).toMatchObject({ title: "First", backlinks: [], hash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  const early = vault.historyFor(first.path)[0]!;
  expect(early).toMatchObject({ author: "hq", message: "Save 20-brain/Plan.md" });
  writeFileSync(path.join(root, first.path), "# External\nChanged with an editor");
  expect(() => vault.write(first.path, "I would overwrite the owner", first.hash)).toThrow(/changed since/);
  expect(vault.historyFor(first.path).map(({ author }) => author)).toEqual(["external", "hq"]);
  expect(vault.restore(first.path, early.id).hash).toEqual(first.hash);
  expect(vault.historyFor(first.path).map(({ author }) => author)).toEqual(["me", "external", "hq"]);
  expect(existsSync(path.join(root, ".git"))).toBe(false);
  expect(existsSync(path.join(dir, "data/vault-history/HEAD"))).toBe(true);
});

it("resolves links, rewrites what moves (including outgoing relative links), and keeps history through a rename", () => {
  const target = vault.write("area/Target.md", "# Target\n" + "Some reusable text.\n".repeat(30)).note;
  const old = vault.historyFor(target.path)[0]!;
  vault.write("area/Reference.md", "# Reference\nRead [[Target#Details|the note]]");
  vault.write("area/Other.md", "# Other");
  const edited = vault.write(target.path, target.content + "[[./Other]]", target.hash).note;
  expect(vault.read(edited.path).backlinks).toMatchObject([{ path: "area/Reference.md" }]);
  const moved = vault.move(target.path, "new/Moved.md");
  expect(moved.content).toContain("[[../area/Other]]");
  expect(vault.read("area/Reference.md").content).toContain("[[../new/Moved#Details|the note]]");
  expect(vault.graph().edges).toEqual([["area/Reference.md", moved.path], [moved.path, "area/Other.md"]]);
  expect(vault.search("reusable")).toMatchObject([{ path: moved.path }]);
  expect(vault.historyFor(moved.path)).toEqual(expect.arrayContaining([old]));
  expect(vault.restore(moved.path, old.id).content).toEqual(target.content);
  expect(() => vault.read(target.path)).toThrow("Note not found");
});

it("retains earlier history even when a rename rewrites the entire note", () => {
  const original = vault.write("Nested/One.md", "[[./Other]]").note;
  vault.write("Nested/Other.md", "Other");
  const version = vault.historyFor(original.path)[0]!;
  const moved = vault.move(original.path, "Deep/Elsewhere/Two.md");
  expect(moved.content).toBe("[[../../Nested/Other]]");
  expect(vault.historyFor(moved.path)).toEqual(expect.arrayContaining([version]));
  expect(vault.restore(moved.path, version.id).content).toBe(original.content);
});

it("trashes a note outside the visible tree and can restore a previous version", () => {
  const note = vault.write("Old.md", "original").note;
  const revision = vault.historyFor(note.path)[0]!;
  vault.trash(note.path);
  expect(vault.tree()).toEqual([]);
  const [entry] = readdirSync(path.join(root, ".trash"));
  expect(readFileSync(path.join(root, ".trash", entry!, note.path), "utf8")).toBe("original");
  expect(() => vault.read(note.path)).toThrow("Note not found");
  expect(vault.restore(note.path, revision.id).content).toBe("original");
});

it("refuses reserved paths, non-Markdown access, traversal, and symlinks", () => {
  const outside = path.join(dir, "external");
  mkdirSync(outside);
  writeFileSync(path.join(outside, "Protected.md"), "outside");
  vault.tree();
  symlinkSync(outside, path.join(root, "linked"), process.platform === "win32" ? "junction" : "dir");
  for (const name of ["../external/Protected.md", "linked/Protected.md", ".git/Bad.md", "x/.obsidian/A.md",
    ".opencode/agent/A.md", ".trash/Secret.md", "C:/other.md", "bad\\name.md", "/absolute.md", "text.txt"]) {
    expect(() => vault.write(name, "bad")).toThrow();
    expect(() => vault.read(name)).toThrow();
  }
  expect(vault.tree()).toEqual([]);
  expect(readFileSync(path.join(outside, "Protected.md"), "utf8")).toBe("outside");
});

it("undoes an append only when the note still has the expected content", () => {
  vault.write("Note.md", "the owner's text");
  const { changes } = vault.append("Note.md", "First addition", "heartbeat");
  expect(vault.read("Note.md").content).toBe("the owner's text\nFirst addition");
  vault.undo(changes);
  expect(vault.read("Note.md").content).toBe("the owner's text");
  const appended = vault.append("Note.md", "Second addition", "brain");
  writeFileSync(path.join(root, "Note.md"), "# the owner was here");
  expect(() => vault.undo(appended.changes)).toThrow("changed since");
  expect(vault.read("Note.md").content).toBe("# the owner was here");
});
