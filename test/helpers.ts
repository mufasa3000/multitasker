import type { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Clock } from "../src/domain/clock.ts";
import type { IdGenerator } from "../src/domain/ids.ts";
import { openDatabase } from "../src/storage/db.ts";

const tempDirs: string[] = [];
process.on("exit", () => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Create a fresh temporary directory, removed when the test process exits. */
export function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "multitasker-test-"));
  tempDirs.push(dir);
  return dir;
}

/** A clock frozen at `iso` that only moves when `advance` is called. */
export function fixedClock(iso: string): Clock & { advance(ms: number): void } {
  let current = new Date(iso).getTime();
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current += ms;
    },
  };
}

/** Deterministic IDs: `<prefix>1`, `<prefix>2`, ... */
export function sequentialIds(prefix = "id"): IdGenerator {
  let counter = 0;
  return () => `${prefix}${String(++counter)}`;
}

/** Open a real migrated database inside `dir`. */
export function openTestDb(dir: string): Database {
  mkdirSync(dir, { recursive: true });
  return openDatabase(join(dir, "test.db"));
}
