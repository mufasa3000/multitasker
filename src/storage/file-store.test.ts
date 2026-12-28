import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DomainError } from "../domain/errors.ts";
import { makeTempDir, sequentialIds } from "../../test/helpers.ts";
import { createFileStore } from "./file-store.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("createFileStore", () => {
  test("save returns key, size and sha256 and read round-trips the bytes", async () => {
    const dir = makeTempDir();
    const store = createFileStore(dir, sequentialIds("k"));
    const data = bytes("hello world");
    const saved = await store.save(data);
    expect(saved.storageKey).toBe("k1");
    expect(saved.sizeBytes).toBe(11);
    expect(saved.sha256).toBe(createHash("sha256").update(data).digest("hex"));
    expect(await store.read(saved.storageKey)).toEqual(data);
  });

  test("round-trips binary data containing every byte value", async () => {
    const store = createFileStore(makeTempDir(), sequentialIds("k"));
    const data = Uint8Array.from({ length: 256 }, (_, i) => i);
    const { storageKey } = await store.save(data);
    expect(await store.read(storageKey)).toEqual(data);
  });

  test("stores the file under <filesDir>/<key> and leaves no .tmp file behind", async () => {
    const dir = makeTempDir();
    const store = createFileStore(dir, sequentialIds("k"));
    const { storageKey } = await store.save(bytes("x"));
    expect(existsSync(join(dir, storageKey))).toBe(true);
    expect(readdirSync(dir)).toEqual([storageKey]);
  });

  test("creates the files directory if it is missing", async () => {
    const dir = join(makeTempDir(), "nested", "files");
    const store = createFileStore(dir, sequentialIds("k"));
    const { storageKey } = await store.save(bytes("x"));
    expect(existsSync(join(dir, storageKey))).toBe(true);
  });

  test("exists reflects whether the file is stored", async () => {
    const store = createFileStore(makeTempDir(), sequentialIds("k"));
    const { storageKey } = await store.save(bytes("x"));
    expect(await store.exists(storageKey)).toBe(true);
    expect(await store.exists("nope")).toBe(false);
  });

  test("remove deletes the file and ignores a missing one", async () => {
    const store = createFileStore(makeTempDir(), sequentialIds("k"));
    const { storageKey } = await store.save(bytes("x"));
    await store.remove(storageKey);
    expect(await store.exists(storageKey)).toBe(false);
    await store.remove(storageKey);
    await store.remove("never-existed");
  });

  test("read of a missing key throws storage_missing", async () => {
    const store = createFileStore(makeTempDir(), sequentialIds("k"));
    const error = await store.read("missing").catch((err: unknown) => err);
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe("storage_missing");
    expect((error as DomainError).message).toBe("file is missing from storage");
  });

  test("never resolves keys outside the files directory", async () => {
    const root = makeTempDir();
    const store = createFileStore(join(root, "files"), sequentialIds("k"));
    await store.save(bytes("x"));
    await Bun.write(join(root, "secret.txt"), "secret");
    expect(await store.exists("../secret.txt")).toBe(false);
    const error = await store.read("../secret.txt").catch((err: unknown) => err);
    expect((error as DomainError).code).toBe("storage_missing");
    await store.remove("../secret.txt");
    expect(existsSync(join(root, "secret.txt"))).toBe(true);
  });

  test("refuses to overwrite an existing key", async () => {
    const store = createFileStore(makeTempDir(), () => "same");
    await store.save(bytes("first"));
    const error = await store.save(bytes("second")).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("storage key");
    expect(new TextDecoder().decode(await store.read("same"))).toBe("first");
  });
});
