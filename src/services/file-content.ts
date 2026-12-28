import { Buffer } from "node:buffer";
import { extractText, getDocumentProxy } from "unpdf";
import type { FileAttachment, FileContent } from "../domain/types.ts";

const BYTES_PER_MB = 1024 * 1024;

/** "25" for 25 MiB, "1.5" for 1.5 MiB: the number shown in size-limit messages. */
export const formatMegabytes = (bytes: number): string =>
  String(Math.round((bytes / BYTES_PER_MB) * 100) / 100);

const TEXT_EXTENSIONS = new Set(["txt", "md", "markdown", "csv"]);
const TEXT_MEDIA_TYPES = new Set(["text/plain", "text/markdown", "text/csv"]);
const IMAGE_MEDIA_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

type FileKind =
  { kind: "text" } | { kind: "pdf" } | { kind: "image"; mediaType: string } | { kind: "other" };

/** Media type without parameters, lowercased (`"Text/CSV; charset=utf-8"` → `"text/csv"`). */
const essence = (mediaType: string): string => (mediaType.split(";")[0] ?? "").trim().toLowerCase();

const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
};

function classify(file: FileAttachment): FileKind {
  const type = essence(file.mediaType);
  const extension = extensionOf(file.originalName);
  if (TEXT_MEDIA_TYPES.has(type) || TEXT_EXTENSIONS.has(extension)) return { kind: "text" };
  if (type === "application/pdf" || extension === "pdf") return { kind: "pdf" };
  if (IMAGE_MEDIA_TYPES.has(type)) return { kind: "image", mediaType: type };
  const imageType = IMAGE_EXTENSIONS[extension];
  if (imageType !== undefined) return { kind: "image", mediaType: imageType };
  return { kind: "other" };
}

/** pdf.js `VerbosityLevel.ERRORS`: no warnings or infos on the console (stdout is the MCP channel). */
const PDFJS_VERBOSITY_ERRORS = 0;

async function pdfText(bytes: Uint8Array): Promise<FileContent> {
  let text: string;
  try {
    const pdf = await getDocumentProxy(bytes, { verbosity: PDFJS_VERBOSITY_ERRORS });
    ({ text } = await extractText(pdf, { mergePages: true }));
  } catch {
    // Any parse failure means the same thing to the caller: the PDF is unreadable.
    return { kind: "unavailable", reason: "PDF could not be read" };
  }
  if (text.trim() === "") return { kind: "unavailable", reason: "PDF has no extractable text" };
  return { kind: "text", text };
}

/**
 * Content of a stored file for Claude (AC-9.3–9.8). `load` is only called when the bytes are
 * needed, so oversized images and unsupported types never touch storage.
 */
export async function readFileContent(
  file: FileAttachment,
  load: () => Promise<Uint8Array>,
  opts: { imageLimitBytes: number },
): Promise<FileContent> {
  const fileKind = classify(file);
  switch (fileKind.kind) {
    case "text":
      return { kind: "text", text: new TextDecoder("utf-8").decode(await load()) };
    case "pdf":
      return pdfText(await load());
    case "image":
      if (file.sizeBytes > opts.imageLimitBytes) {
        return {
          kind: "unavailable",
          reason: `image is larger than ${formatMegabytes(opts.imageLimitBytes)} MB`,
        };
      }
      return {
        kind: "image",
        mediaType: fileKind.mediaType,
        base64: Buffer.from(await load()).toString("base64"),
      };
    case "other":
      return {
        kind: "unavailable",
        reason: `content not available for this file type (${file.mediaType})`,
      };
    default: {
      const unreachable: never = fileKind;
      return unreachable;
    }
  }
}
