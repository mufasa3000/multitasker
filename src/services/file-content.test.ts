import { describe, expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FileAttachment } from "../domain/types.ts";
import { readFileContent } from "./file-content.ts";

const FIXTURES = join(import.meta.dir, "../../test/fixtures");
const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)));

const MB = 1024 * 1024;
const OPTS = { imageLimitBytes: 5 * MB };

const file = (originalName: string, mediaType: string, sizeBytes = 10): FileAttachment => ({
  id: "f1",
  projectId: "p1",
  originalName,
  mediaType,
  sizeBytes,
  sha256: "x",
  description: "d",
  storageKey: "k1",
  createdAt: "2026-03-01T10:00:00.000Z",
  updatedAt: "2026-03-01T10:00:00.000Z",
});

const loader = (bytes: Uint8Array) => () => Promise.resolve(bytes);
const neverLoad = () => Promise.reject(new Error("bytes must not be loaded"));
const utf8 = (text: string) => new TextEncoder().encode(text);

describe("readFileContent", () => {
  describe("text (AC-9.3)", () => {
    test.each([
      ["notes.txt", "application/octet-stream"],
      ["notes.md", ""],
      ["notes.markdown", "application/octet-stream"],
      ["NOTES.TXT", "application/octet-stream"],
      ["notes", "text/plain"],
      ["notes", "text/markdown"],
      ["notes", "text/csv; charset=utf-8"],
      ["notes", "TEXT/PLAIN"],
    ])("%s (%s) is decoded as UTF-8 text", async (name, mediaType) => {
      const content = await readFileContent(
        file(name, mediaType),
        loader(utf8("héllo\nwörld")),
        OPTS,
      );
      expect(content).toEqual({ kind: "text", text: "héllo\nwörld" });
    });

    test("a CSV fixture is returned verbatim", async () => {
      const bytes = fixture("sample.csv");
      const content = await readFileContent(file("sample.csv", "text/csv"), loader(bytes), OPTS);
      expect(content).toEqual({
        kind: "text",
        text: readFileSync(join(FIXTURES, "sample.csv"), "utf8"),
      });
    });
  });

  describe("PDF", () => {
    test("a PDF with a text layer returns the extracted text (AC-9.4)", async () => {
      const content = await readFileContent(
        file("doc.pdf", "application/pdf"),
        loader(fixture("text.pdf")),
        OPTS,
      );
      expect(content).toEqual({ kind: "text", text: "Synthetic fixture text" });
    });

    test("a PDF is recognised by extension when the media type is generic", async () => {
      const content = await readFileContent(
        file("doc.PDF", "application/octet-stream"),
        loader(fixture("text.pdf")),
        OPTS,
      );
      expect(content).toEqual({ kind: "text", text: "Synthetic fixture text" });
    });

    test("a PDF without extractable text is unavailable (AC-9.8)", async () => {
      const content = await readFileContent(
        file("scan.pdf", "application/pdf"),
        loader(fixture("no-text.pdf")),
        OPTS,
      );
      expect(content).toEqual({ kind: "unavailable", reason: "PDF has no extractable text" });
    });

    test("a PDF that cannot be parsed is unavailable", async () => {
      const content = await readFileContent(
        file("broken.pdf", "application/pdf"),
        loader(utf8("this is not a pdf")),
        OPTS,
      );
      expect(content).toEqual({ kind: "unavailable", reason: "PDF could not be read" });
    });

    test("pdf.js logs no warnings while parsing a damaged PDF (stdout is the MCP channel)", async () => {
      const methods = ["log", "info", "debug", "warn"] as const;
      const spies = methods.map((method) =>
        spyOn(console, method).mockImplementation(() => undefined),
      );
      try {
        const content = await readFileContent(
          file("broken.pdf", "application/pdf"),
          loader(utf8("%PDF-1.4\nnot really")),
          OPTS,
        );

        expect(content).toEqual({ kind: "unavailable", reason: "PDF could not be read" });
        for (const spy of spies) expect(spy).not.toHaveBeenCalled();
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });
  });

  describe("images (AC-9.5, AC-9.6)", () => {
    test("a PNG within the limit is returned as base64 with its media type", async () => {
      const bytes = fixture("pixel.png");
      const content = await readFileContent(
        file("pixel.png", "image/png", bytes.byteLength),
        loader(bytes),
        OPTS,
      );
      expect(content).toEqual({
        kind: "image",
        mediaType: "image/png",
        base64: Buffer.from(bytes).toString("base64"),
      });
    });

    test.each([
      ["a.png", "image/png"],
      ["a.jpg", "image/jpeg"],
      ["a.jpeg", "image/jpeg"],
      ["a.gif", "image/gif"],
      ["a.webp", "image/webp"],
    ])("%s with a generic media type is an image of type %s", async (name, expected) => {
      const content = await readFileContent(
        file(name, "application/octet-stream"),
        loader(new Uint8Array([1, 2, 3])),
        OPTS,
      );
      expect(content).toEqual({ kind: "image", mediaType: expected, base64: "AQID" });
    });

    test.each(["image/png", "image/jpeg", "image/gif", "image/webp"])(
      "media type %s is an image regardless of extension",
      async (mediaType) => {
        const content = await readFileContent(
          file("upload", mediaType),
          loader(new Uint8Array([1])),
          OPTS,
        );
        expect(content).toMatchObject({ kind: "image", mediaType });
      },
    );

    test("an image exactly at the limit is returned", async () => {
      const content = await readFileContent(
        file("big.png", "image/png", 5 * MB),
        loader(new Uint8Array([1])),
        OPTS,
      );
      expect(content.kind).toBe("image");
    });

    test("an image over the limit is unavailable without loading its bytes", async () => {
      const content = await readFileContent(
        file("big.png", "image/png", 5 * MB + 1),
        neverLoad,
        OPTS,
      );
      expect(content).toEqual({ kind: "unavailable", reason: "image is larger than 5 MB" });
    });

    test("the reason uses the configured image limit", async () => {
      const content = await readFileContent(file("big.png", "image/png", 3 * MB), neverLoad, {
        imageLimitBytes: 2 * MB,
      });
      expect(content).toEqual({ kind: "unavailable", reason: "image is larger than 2 MB" });
    });
  });

  describe("other types (AC-9.6)", () => {
    test("a .docx is unavailable with its type named, without loading its bytes", async () => {
      const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
      const content = await readFileContent(file("plan.docx", docx), neverLoad, OPTS);
      expect(content).toEqual({
        kind: "unavailable",
        reason: `content not available for this file type (${docx})`,
      });
    });

    test("SVG and HTML are not treated as images or text", async () => {
      for (const [name, mediaType] of [
        ["x.svg", "image/svg+xml"],
        ["x.html", "text/html"],
      ] as const) {
        const content = await readFileContent(file(name, mediaType), neverLoad, OPTS);
        expect(content).toEqual({
          kind: "unavailable",
          reason: `content not available for this file type (${mediaType})`,
        });
      }
    });
  });
});
