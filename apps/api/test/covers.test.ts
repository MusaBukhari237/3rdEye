import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openDatabase, type Db } from "../src/db/index.js";
import { fetchLinkImage, TodoCovers } from "../src/web/covers.js";
import { saveFile } from "../src/repo/files.js";
import { createTodo, getTodo, updateTodo } from "../src/repo/todos.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jk90AAAAASUVORK5CYII=", "base64");
const zone = "Asia/Karachi";
let db: Db;
beforeEach(() => { db = openDatabase(":memory:"); });
afterEach(() => db.close());

it("resolves an og:image relative to the redirected address and checks the image bytes", async () => {
  const fetch = vi.fn().mockResolvedValueOnce({
    url: "https://example.test/articles/one", contentType: "text/html", charset: null,
    body: Buffer.from('<meta property="og:image" content="../images/cover.png">'),
  }).mockResolvedValueOnce({ url: "https://example.test/images/cover.png", contentType: "text/plain", charset: null, body: png });
  expect(await fetchLinkImage("https://redirect.test/old-url", fetch)).toEqual(png);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(["https://redirect.test/old-url", "https://example.test/images/cover.png"]);
});

it("uses a YouTube thumbnail and rejects SVG wearing a PNG header", async () => {
  const fetch = vi.fn().mockResolvedValue({
    url: "https://i.ytimg.com/vi/1234567890a/hqdefault.jpg", contentType: "image/png", charset: null, body: Buffer.from("<svg/>"),
  });
  await expect(fetchLinkImage("https://youtu.be/1234567890a", fetch)).resolves.toBeUndefined();
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[0]).toBe("https://i.ytimg.com/vi/1234567890a/hqdefault.jpg");
  expect(() => saveFile(db, Buffer.from("<svg/>"), "image/png")).toThrow(/valid PNG/);
  expect(() => saveFile(db, png, "image/jpeg")).toThrow(/declared MIME type/);
});

it("uses the Library's public-address checks", async () => {
  await expect(fetchLinkImage("http://127.0.0.1/example")).rejects.toThrow("private network");
});

it("uses the downloaded image ahead of built-in art", async () => {
  const covers = new TodoCovers(db, async () => png);
  const todo = createTodo(db, { title: "Read", cover: "art:reading", description: "https://example.test/" }, zone);
  covers.schedule(todo);
  await vi.waitFor(() => expect(getTodo(db, todo.id).cover).toMatch(/^\/files\//));
  const file = db.prepare("SELECT mime, data FROM files WHERE id = ?").get(getTodo(db, todo.id).cover.slice(7)) as { mime: string; data: Buffer };
  expect(file).toMatchObject({ mime: "image/png", data: png });
  await covers.stop();
});

it("leaves an upload picked while a preview request was running in place", async () => {
  let release!: (data: Buffer) => void;
  const covers = new TodoCovers(db, () => new Promise((resolve) => { release = resolve; }));
  const todo = createTodo(db, { title: "Read", description: "https://example.test/" }, zone);
  covers.schedule(todo);
  const upload = saveFile(db, png, "image/png");
  updateTodo(db, todo.id, { cover: upload }, zone);
  release(png);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(getTodo(db, todo.id).cover).toBe(upload);
  expect(db.prepare("SELECT COUNT(*) FROM files").pluck().get()).toBe(1);
  await covers.stop();
});
