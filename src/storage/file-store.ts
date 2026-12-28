import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DomainError } from "../domain/errors.ts";
import type { IdGenerator } from "../domain/ids.ts";

export interface FileStore {
  save(bytes: Uint8Array): Promise<{ storageKey: string; sizeBytes: number; sha256: string }>;
  read(storageKey: string): Promise<Uint8Array>;
  remove(storageKey: string): Promise<void>;
  exists(storageKey: string): Promise<boolean>;
}

const SAFE_KEY = /^[A-Za-z0-9_-]+$/;

export function createFileStore(filesDir: string, ids: IdGenerator): FileStore {
  /** Keys come from the database, but never let one escape the files directory. */
  const pathFor = (storageKey: string): string | null =>
    SAFE_KEY.test(storageKey) ? join(filesDir, storageKey) : null;

  const exists = async (storageKey: string): Promise<boolean> => {
    const path = pathFor(storageKey);
    if (path === null) return false;
    return stat(path).then(
      (info) => info.isFile(),
      () => false,
    );
  };

  return {
    exists,

    async save(bytes) {
      await mkdir(filesDir, { recursive: true });
      const storageKey = ids();
      const finalPath = pathFor(storageKey);
      if (finalPath === null) throw new Error(`invalid storage key "${storageKey}"`);
      if (await exists(storageKey)) throw new Error(`storage key "${storageKey}" already exists`);

      const tmpPath = `${finalPath}.tmp`;
      try {
        await writeFile(tmpPath, bytes);
        await rename(tmpPath, finalPath);
      } catch (error) {
        await rm(tmpPath, { force: true });
        throw error;
      }
      return {
        storageKey,
        sizeBytes: bytes.byteLength,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
    },

    async read(storageKey) {
      const path = pathFor(storageKey);
      const missing = new DomainError("storage_missing", "file is missing from storage");
      if (path === null) throw missing;
      try {
        return new Uint8Array(await readFile(path));
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") throw missing;
        throw error;
      }
    },

    async remove(storageKey) {
      const path = pathFor(storageKey);
      if (path === null) return;
      await rm(path, { force: true });
    },
  };
}
