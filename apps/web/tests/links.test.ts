import { describe, expect, it } from "vitest";
import { detectKind, extractUrls, toUrl } from "@/lib/links";

describe("toUrl", () => {
  it("accepts http, www and bare links with a path", () => {
    expect(toUrl("https://example.com/a?b=1#c")).toBe("https://example.com/a?b=1#c");
    expect(toUrl("www.example.com")).toBe("https://www.example.com");
    expect(toUrl("youtu.be/dQw4w9WgXcQ")).toBe("https://youtu.be/dQw4w9WgXcQ");
  });

  it("rejects words, file names, emails and other schemes", () => {
    for (const token of ["hello", "e.g.", "notes.md", "me@example.com", "javascript:alert(1)", "ftp://x.com", "https://", "3.5/5"]) {
      expect(toUrl(token), token).toBeNull();
    }
  });

  it("drops surrounding punctuation but keeps balanced brackets", () => {
    expect(toUrl("(https://example.com).")).toBe("https://example.com");
    expect(toUrl("<https://example.com/x>,")).toBe("https://example.com/x");
    expect(toUrl("https://en.wikipedia.org/wiki/Foo_(bar)")).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
  });
});

describe("extractUrls", () => {
  it("reads one per line, spaces and commas, without duplicates", () => {
    const text = "https://a.com/1\nhttps://b.com/2 https://a.com/1,https://c.com/3, www.d.com";
    expect(extractUrls(text)).toEqual([
      "https://a.com/1",
      "https://b.com/2",
      "https://c.com/3",
      "https://www.d.com",
    ]);
  });

  it("keeps commas that belong to a link", () => {
    expect(extractUrls("https://maps.example.com/@1.5,2.5")).toEqual(["https://maps.example.com/@1.5,2.5"]);
  });

  it("returns nothing for plain text", () => {
    expect(extractUrls("no links here")).toEqual([]);
  });
});

describe("detectKind", () => {
  it("is a link only when the whole content is links", () => {
    expect(detectKind("  https://example.com  ")).toBe("link");
    expect(detectKind("https://a.com\nhttps://b.com")).toBe("link");
    expect(detectKind("read https://example.com later")).toBe("text");
    expect(detectKind("buy milk")).toBe("text");
    expect(detectKind("")).toBe("text");
  });
});
