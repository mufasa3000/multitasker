import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "./helpers.ts";

describe("test helpers", () => {
  test("makeTempDir creates distinct directories", () => {
    const a = makeTempDir();
    const b = makeTempDir();
    expect(a).not.toBe(b);
    expect(existsSync(a)).toBe(true);
  });

  test("fixedClock stays put until advanced", () => {
    const clock = fixedClock("2026-11-23T10:00:00.000Z");
    expect(clock.now().toISOString()).toBe("2026-11-23T10:00:00.000Z");
    clock.advance(60_000);
    expect(clock.now().toISOString()).toBe("2026-11-23T10:01:00.000Z");
  });

  test("sequentialIds counts up from 1 with an optional prefix", () => {
    const ids = sequentialIds();
    expect([ids(), ids()]).toEqual(["id1", "id2"]);
    expect(sequentialIds("todo")()).toBe("todo1");
  });

  test("openTestDb returns a migrated database", () => {
    const db = openTestDb(makeTempDir());
    // Migration 004 adds the built-in Unassigned inbox.
    expect(db.query("SELECT id FROM projects").all()).toEqual([{ id: "inbox" }]);
  });
});
