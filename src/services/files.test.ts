import { describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { DomainError, type DomainErrorCode } from "../domain/errors.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createFilesRepo, type FilesRepo } from "../storage/files-repo.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createFilesService } from "./files.ts";

const NOW = "2026-03-01T10:00:00.000Z";
const MB = 1024 * 1024;
const FIXTURES = join(import.meta.dir, "../../test/fixtures");

function setup(options: { uploadLimitBytes?: number; repo?: (real: FilesRepo) => FilesRepo } = {}) {
  const dir = makeTempDir();
  const filesDir = join(dir, "files");
  const db = openTestDb(dir);
  createProjectsRepo(db).insert({
    id: "p1",
    name: "Alpha",
    description: null,
    isInbox: false,
    createdAt: NOW,
    updatedAt: NOW,
  });
  const clock = fixedClock(NOW);
  const store = createFileStore(filesDir, sequentialIds("k"));
  const realRepo = createFilesRepo(db);
  const service = createFilesService({
    repo: options.repo?.(realRepo) ?? realRepo,
    files: store,
    ids: sequentialIds("f"),
    clock,
    uploadLimitBytes: options.uploadLimitBytes ?? 25 * MB,
  });
  const storedFiles = (): string[] => {
    try {
      return readdirSync(filesDir);
    } catch {
      return [];
    }
  };
  return { db, clock, store, filesDir, storedFiles, service };
}

const bytesOf = (text: string) => new TextEncoder().encode(text);
const upload = (
  overrides: Partial<{
    originalName: string;
    mediaType: string;
    bytes: Uint8Array;
    description: unknown;
  }> = {},
) => ({
  originalName: "sow.pdf",
  mediaType: "application/pdf",
  bytes: bytesOf("%PDF-fake"),
  description: "Signed SOW, scope and dates",
  ...overrides,
});

const expectRejects = async (
  promise: Promise<unknown>,
  code: DomainErrorCode,
  message?: string,
  field?: string,
) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(DomainError);
  expect((error as DomainError).code).toBe(code);
  if (message !== undefined) expect((error as DomainError).message).toBe(message);
  if (field !== undefined) expect((error as DomainError).field).toBe(field);
};

describe("files service", () => {
  describe("upload", () => {
    test("stores the bytes and records name, type, size, checksum, description and time (AC-7.1)", async () => {
      const { service, storedFiles, filesDir } = setup();
      const bytes = bytesOf("%PDF-1.4 synthetic");
      const file = await service.upload("p1", upload({ bytes, description: "  Signed SOW " }));
      expect(file).toEqual({
        id: "f1",
        projectId: "p1",
        originalName: "sow.pdf",
        mediaType: "application/pdf",
        sizeBytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        description: "Signed SOW",
        storageKey: "k1",
        createdAt: NOW,
        updatedAt: NOW,
      });
      expect(service.get("f1")).toEqual(file);
      expect(storedFiles()).toEqual(["k1"]);
      expect(new Uint8Array(readFileSync(join(filesDir, "k1")))).toEqual(bytes);
    });

    test("the original filename is metadata only, never the storage path", async () => {
      const { service, storedFiles } = setup();
      const file = await service.upload("p1", upload({ originalName: "../../etc/passwd" }));
      expect(file.originalName).toBe("../../etc/passwd");
      expect(storedFiles()).toEqual([file.storageKey]);
    });

    test("an empty media type defaults to application/octet-stream", async () => {
      const { service } = setup();
      const file = await service.upload("p1", upload({ mediaType: "  " }));
      expect(file.mediaType).toBe("application/octet-stream");
    });

    test("bytes round-trip through read (AC-7.5)", async () => {
      const { service } = setup();
      const bytes = new Uint8Array(readFileSync(join(FIXTURES, "pixel.png")));
      const uploaded = await service.upload("p1", upload({ originalName: "pixel.png", bytes }));
      const { file, bytes: read } = await service.read(uploaded.id);
      expect(file).toEqual(uploaded);
      expect(read).toEqual(bytes);
    });

    test("a missing or whitespace description is rejected and nothing is stored (AC-7.2)", async () => {
      const { service, storedFiles } = setup();
      for (const description of ["", "   ", undefined]) {
        await expectRejects(
          service.upload("p1", upload({ description })),
          "validation",
          "description is required",
          "description",
        );
      }
      expect(service.list("p1")).toEqual([]);
      expect(storedFiles()).toEqual([]);
    });

    test("the description is checked before the file size", async () => {
      const { service } = setup();
      await expectRejects(
        service.upload("p1", upload({ description: "", bytes: new Uint8Array() })),
        "validation",
        "description is required",
      );
    });

    test("an empty file is rejected and nothing is stored (AC-7.4)", async () => {
      const { service, storedFiles } = setup();
      await expectRejects(
        service.upload("p1", upload({ bytes: new Uint8Array() })),
        "validation",
        "file is empty",
      );
      expect(service.list("p1")).toEqual([]);
      expect(storedFiles()).toEqual([]);
    });

    test("a file over the upload limit is too_large naming the limit (AC-7.3)", async () => {
      const { service, storedFiles } = setup();
      await expectRejects(
        service.upload("p1", upload({ bytes: new Uint8Array(25 * MB + 1) })),
        "too_large",
        "file is larger than the 25 MB limit",
      );
      expect(service.list("p1")).toEqual([]);
      expect(storedFiles()).toEqual([]);
    });

    test("a file exactly at the limit is accepted and the message uses the configured limit", async () => {
      const { service } = setup({ uploadLimitBytes: 2 * MB });
      expect(
        (await service.upload("p1", upload({ bytes: new Uint8Array(2 * MB) }))).sizeBytes,
      ).toBe(2 * MB);
      await expectRejects(
        service.upload("p1", upload({ bytes: new Uint8Array(2 * MB + 1) })),
        "too_large",
        "file is larger than the 2 MB limit",
      );
    });

    test("an unknown project is not_found and nothing is stored", async () => {
      const { service, storedFiles } = setup();
      await expectRejects(
        service.upload("nope", upload()),
        "not_found",
        'No project with ID "nope"',
      );
      expect(storedFiles()).toEqual([]);
    });

    test("a failure after the bytes are saved removes the stored file (no partial item)", async () => {
      const { service, storedFiles, db } = setup({
        repo: (real) => ({
          ...real,
          insert: () => {
            throw new Error("disk full");
          },
        }),
      });
      const error = await service.upload("p1", upload()).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe("disk full");
      expect(storedFiles()).toEqual([]);
      expect(db.query("SELECT count(*) AS n FROM files").get()).toEqual({ n: 0 });
    });
  });

  test("list is newest first", async () => {
    const { service } = setup();
    await service.upload("p1", upload({ originalName: "a.txt" }));
    await service.upload("p1", upload({ originalName: "b.txt" }));
    expect(service.list("p1").map((f) => f.originalName)).toEqual(["b.txt", "a.txt"]);
  });

  test("updateDescription changes the description; empty is rejected (AC-7.6)", async () => {
    const { service, clock } = setup();
    await service.upload("p1", upload());
    clock.advance(1000);
    const updated = service.updateDescription("f1", "  New description ");
    expect(updated).toMatchObject({
      description: "New description",
      createdAt: NOW,
      updatedAt: "2026-03-01T10:00:01.000Z",
    });
    expect(service.get("f1").description).toBe("New description");
    expect(() => service.updateDescription("f1", " ")).toThrow("description is required");
    expect(service.get("f1").description).toBe("New description");
  });

  test("remove deletes the row and the stored copy (AC-7.7)", async () => {
    const { service, store, storedFiles } = setup();
    const file = await service.upload("p1", upload());
    await service.remove(file.id);
    expect(service.list("p1")).toEqual([]);
    expect(await store.exists(file.storageKey)).toBe(false);
    expect(storedFiles()).toEqual([]);
  });

  test("read of a file whose stored copy is missing is storage_missing", async () => {
    const { service, filesDir } = setup();
    const file = await service.upload("p1", upload());
    rmSync(join(filesDir, file.storageKey));
    await expectRejects(service.read(file.id), "storage_missing", "file is missing from storage");
  });

  describe("getContent", () => {
    test("returns the file and its text content", async () => {
      const { service } = setup();
      const file = await service.upload(
        "p1",
        upload({ originalName: "notes.md", mediaType: "text/markdown", bytes: bytesOf("# Hi") }),
      );
      expect(await service.getContent(file.id, { imageLimitBytes: 5 * MB })).toEqual({
        file,
        content: { kind: "text", text: "# Hi" },
      });
    });

    test("returns extracted PDF text", async () => {
      const { service } = setup();
      const bytes = new Uint8Array(readFileSync(join(FIXTURES, "text.pdf")));
      const file = await service.upload("p1", upload({ bytes }));
      const { content } = await service.getContent(file.id, { imageLimitBytes: 5 * MB });
      expect(content).toEqual({ kind: "text", text: "Synthetic fixture text" });
    });

    test("applies the image limit passed by the caller", async () => {
      const { service } = setup();
      const bytes = new Uint8Array(readFileSync(join(FIXTURES, "pixel.png")));
      const file = await service.upload(
        "p1",
        upload({ originalName: "pixel.png", mediaType: "image/png", bytes }),
      );
      expect((await service.getContent(file.id, { imageLimitBytes: 5 * MB })).content.kind).toBe(
        "image",
      );
      expect((await service.getContent(file.id, { imageLimitBytes: 10 })).content.kind).toBe(
        "unavailable",
      );
    });

    test("a text file whose stored copy is missing is storage_missing", async () => {
      const { service, filesDir } = setup();
      const file = await service.upload(
        "p1",
        upload({ originalName: "a.txt", mediaType: "text/plain", bytes: bytesOf("x") }),
      );
      rmSync(join(filesDir, file.storageKey));
      await expectRejects(
        service.getContent(file.id, { imageLimitBytes: 5 * MB }),
        "storage_missing",
      );
    });

    test("an unsupported-type file whose stored copy is missing is storage_missing", async () => {
      const { service, filesDir } = setup();
      const file = await service.upload(
        "p1",
        upload({ originalName: "a.bin", mediaType: "application/zip", bytes: bytesOf("x") }),
      );
      rmSync(join(filesDir, file.storageKey));
      await expectRejects(
        service.getContent(file.id, { imageLimitBytes: 5 * MB }),
        "storage_missing",
        "file is missing from storage",
      );
    });

    test("an over-limit image whose stored copy is missing is storage_missing", async () => {
      const { service, filesDir } = setup();
      const bytes = new Uint8Array(readFileSync(join(FIXTURES, "pixel.png")));
      const file = await service.upload(
        "p1",
        upload({ originalName: "pixel.png", mediaType: "image/png", bytes }),
      );
      rmSync(join(filesDir, file.storageKey));
      await expectRejects(
        service.getContent(file.id, { imageLimitBytes: 10 }),
        "storage_missing",
        "file is missing from storage",
      );
    });
  });

  test("unknown ids are not_found", async () => {
    const { service } = setup();
    expect(() => service.get("nope")).toThrow('No file with ID "nope"');
    expect(() => service.updateDescription("nope", "d")).toThrow('No file with ID "nope"');
    expect(() => service.list("nope")).toThrow('No project with ID "nope"');
    await expectRejects(service.read("nope"), "not_found");
    await expectRejects(service.getContent("nope", { imageLimitBytes: 1 }), "not_found");
    await expectRejects(service.remove("nope"), "not_found");
  });

  test("every write runs inside BEGIN IMMEDIATE ... COMMIT", async () => {
    const { db, service } = setup();
    const run = spyOn(db, "run");
    await service.upload("p1", upload());
    service.updateDescription("f1", "x");
    await service.remove("f1");
    const statements = run.mock.calls.map((call) => call[0]);
    expect(statements.filter((s) => s === "BEGIN IMMEDIATE")).toHaveLength(3);
    expect(statements.filter((s) => s === "COMMIT")).toHaveLength(3);
  });
});
