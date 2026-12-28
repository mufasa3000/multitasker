import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { makeTempDir } from "../../test/helpers.ts";
import { openDatabase, readDataVersion, withWriteTransaction } from "./db.ts";

function pragma(db: Database, name: string): unknown {
  const row = db.query<Record<string, unknown>, []>(`PRAGMA ${name}`).get();
  return row === null ? null : Object.values(row)[0];
}

describe("openDatabase", () => {
  test("sets busy_timeout 5000, WAL journal mode and foreign keys on", () => {
    const db = openDatabase(join(makeTempDir(), "a.db"));
    expect(pragma(db, "busy_timeout")).toBe(5000);
    expect(pragma(db, "journal_mode")).toBe("wal");
    expect(pragma(db, "foreign_keys")).toBe(1);
  });

  test("runs migrations so the schema exists", () => {
    const db = openDatabase(join(makeTempDir(), "a.db"));
    const tables = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(tables).toEqual([
      "app_state",
      "files",
      "linear_seen",
      "links",
      "notes",
      "projects",
      "slack_threads",
      "snapshots",
      "todo_linear_issues",
      "todos",
    ]);
  });

  test("reopening an existing database keeps its data", () => {
    const path = join(makeTempDir(), "a.db");
    const first = openDatabase(path);
    first.run(
      "INSERT INTO projects (id, name, name_key, created_at, updated_at) VALUES ('p1', 'A', 'a', 't', 't')",
    );
    first.close();
    const second = openDatabase(path);
    expect(second.query("SELECT id FROM projects WHERE is_inbox = 0").all()).toEqual([
      { id: "p1" },
    ]);
  });
});

describe("withWriteTransaction", () => {
  function insertProject(db: Database, id: string): void {
    db.run(
      "INSERT INTO projects (id, name, name_key, created_at, updated_at) VALUES (?, ?, ?, 't', 't')",
      [id, id, id],
    );
  }
  const count = (db: Database): number =>
    db.query<{ n: number }, []>("SELECT count(*) AS n FROM projects WHERE is_inbox = 0").get()?.n ??
    -1;

  test("commits and returns the callback result", () => {
    const db = openDatabase(join(makeTempDir(), "a.db"));
    const result = withWriteTransaction(db, () => {
      insertProject(db, "p1");
      return "done";
    });
    expect(result).toBe("done");
    expect(count(db)).toBe(1);
  });

  test("rolls back and rethrows when the callback throws", () => {
    const db = openDatabase(join(makeTempDir(), "a.db"));
    expect(() =>
      withWriteTransaction(db, () => {
        insertProject(db, "p1");
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(count(db)).toBe(0);
    // the connection is usable afterwards (no dangling transaction)
    withWriteTransaction(db, () => {
      insertProject(db, "p2");
    });
    expect(count(db)).toBe(1);
  });

  test("a second connection waits for the write lock and fails with SQLITE_BUSY when it stays held", () => {
    const path = join(makeTempDir(), "a.db");
    const writer = openDatabase(path);
    const other = openDatabase(path);
    other.run("PRAGMA busy_timeout = 50");

    withWriteTransaction(writer, () => {
      insertProject(writer, "p1");
      expect(() => {
        withWriteTransaction(other, () => {
          insertProject(other, "p2");
        });
      }).toThrow(/locked|busy/i);
    });

    // once the first transaction committed, the second connection can write
    withWriteTransaction(other, () => {
      insertProject(other, "p2");
    });
    expect(count(writer)).toBe(2);
  });

  test("connections see each other's committed writes", () => {
    const path = join(makeTempDir(), "a.db");
    const a = openDatabase(path);
    const b = openDatabase(path);
    withWriteTransaction(a, () => {
      insertProject(a, "p1");
    });
    expect(count(b)).toBe(1);
  });

  test("readDataVersion changes on another connection's commit, not on its own", () => {
    const path = join(makeTempDir(), "a.db");
    const a = openDatabase(path);
    const b = openDatabase(path);
    const initial = readDataVersion(a);

    withWriteTransaction(a, () => {
      insertProject(a, "p1");
    });
    expect(readDataVersion(a)).toBe(initial);

    withWriteTransaction(b, () => {
      insertProject(b, "p2");
    });
    expect(readDataVersion(a)).not.toBe(initial);
  });
});
