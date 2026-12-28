import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeTempDir, openTestDb } from "../../test/helpers.ts";
import { migrate } from "./migrate.ts";

function userVersion(db: ReturnType<typeof openTestDb>): number {
  return db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? -1;
}

function migrationsDir(files: Record<string, string>): string {
  const dir = join(makeTempDir(), "migrations");
  mkdirSync(dir);
  for (const [name, sql] of Object.entries(files)) writeFileSync(join(dir, name), sql);
  return dir;
}

describe("migrate with the bundled migrations", () => {
  test("sets user_version to the latest migration number", () => {
    expect(userVersion(openTestDb(makeTempDir()))).toBe(6);
  });

  test("is idempotent", () => {
    const db = openTestDb(makeTempDir());
    migrate(db);
    migrate(db);
    expect(userVersion(db)).toBe(6);
  });

  test("keeps existing data when run again", () => {
    const db = openTestDb(makeTempDir());
    db.run(
      "INSERT INTO projects (id, name, name_key, created_at, updated_at) VALUES ('p1', 'A', 'a', 't', 't')",
    );
    migrate(db);
    expect(db.query("SELECT id FROM projects ORDER BY id").all()).toEqual([
      { id: "inbox" },
      { id: "p1" },
    ]);
  });

  test("003 gives todos created before priorities existed priority medium (AC-12.6)", () => {
    const dir = makeTempDir();
    const before = join(dir, "before");
    mkdirSync(before);
    for (const name of ["001-initial.sql", "002-linear-retry-not-before.sql"]) {
      copyFileSync(join(import.meta.dir, "migrations", name), join(before, name));
    }
    const db = new Database(join(dir, "old.db"));
    migrate(db, before);
    expect(userVersion(db)).toBe(2);
    db.run(
      "INSERT INTO projects (id, name, name_key, created_at, updated_at) VALUES ('p1', 'A', 'a', 't', 't')",
    );
    db.run(
      "INSERT INTO todos (id, project_id, title, done, created_at, updated_at) VALUES ('t1', 'p1', 'Old', 1, 't', 't')",
    );

    migrate(db);

    expect(userVersion(db)).toBe(6);
    expect(db.query("SELECT id, title, done, priority FROM todos").all()).toEqual([
      { id: "t1", title: "Old", done: 1, priority: "medium" },
    ]);
    expect(() =>
      db.run(
        "INSERT INTO todos (id, project_id, title, priority, created_at, updated_at) VALUES ('t2', 'p1', 'x', 'urgent', 't', 't')",
      ),
    ).toThrow();
  });
});

/** A database migrated only up to `version` with the bundled migrations. */
function dbAtVersion(version: number): Database {
  const dir = makeTempDir();
  const before = join(dir, "before");
  mkdirSync(before);
  for (const name of readdirSync(join(import.meta.dir, "migrations"))) {
    if (Number(name.slice(0, 3)) <= version) {
      copyFileSync(join(import.meta.dir, "migrations", name), join(before, name));
    }
  }
  const db = new Database(join(dir, "old.db"));
  db.run("PRAGMA foreign_keys = ON");
  migrate(db, before);
  expect(userVersion(db)).toBe(version);
  return db;
}

describe("004-linear-todos", () => {
  const insertProject = (db: Database, id: string, name: string): void => {
    db.run(
      "INSERT INTO projects (id, name, name_key, created_at, updated_at) VALUES (?, ?, ?, 't0', 't0')",
      [id, name, name.toLowerCase()],
    );
  };
  const insertRef = (
    db: Database,
    ref: {
      id: string;
      projectId: string;
      kind: "issue" | "project";
      key: string;
      description?: string;
      snapshot?: object;
      lastError?: string;
      retryNotBefore?: string;
      createdAt: string;
    },
  ): void => {
    db.run(
      `INSERT INTO linear_refs (id, project_id, kind, url, linear_key, description, snapshot_json,
         snapshot_fetched_at, last_error, last_attempt_at, retry_not_before, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ref.id,
        ref.projectId,
        ref.kind,
        `https://linear.app/acme/${ref.kind}/${ref.key.toLowerCase()}`,
        ref.key,
        ref.description ?? null,
        ref.snapshot === undefined ? null : JSON.stringify(ref.snapshot),
        ref.snapshot === undefined ? null : "2026-01-01T00:00:00.000Z",
        ref.lastError ?? null,
        ref.lastError === undefined ? null : "2026-01-02T00:00:00.000Z",
        ref.retryNotBefore ?? null,
        ref.createdAt,
        ref.createdAt,
      ],
    );
  };

  test("adds the Unassigned inbox, a single one only", () => {
    const db = dbAtVersion(3);
    insertProject(db, "p1", "Alpha");
    migrate(db);
    expect(userVersion(db)).toBe(6);
    expect(
      db.query("SELECT id, name, name_key, description, is_inbox FROM projects ORDER BY id").all(),
    ).toEqual([
      { id: "inbox", name: "Unassigned", name_key: "unassigned", description: null, is_inbox: 1 },
      { id: "p1", name: "Alpha", name_key: "alpha", description: null, is_inbox: 0 },
    ]);
    const inbox = db
      .query<{ created_at: string }, []>("SELECT created_at FROM projects WHERE id = 'inbox'")
      .get();
    expect(new Date(inbox?.created_at ?? "").toISOString()).toBe(inbox?.created_at ?? "");
    expect(() => {
      db.run("UPDATE projects SET is_inbox = 1 WHERE id = 'p1'");
    }).toThrow(/UNIQUE/);
    expect(() => {
      db.run("UPDATE projects SET is_inbox = 2 WHERE id = 'p1'");
    }).toThrow(/CHECK/);
  });

  test("an existing project named Unassigned (any case) becomes the inbox", () => {
    const db = dbAtVersion(3);
    insertProject(db, "p1", "UNASSIGNED");
    db.run(
      "INSERT INTO todos (id, project_id, title, created_at, updated_at) VALUES ('t1', 'p1', 'x', 't', 't')",
    );
    migrate(db);
    expect(db.query("SELECT id, name, is_inbox FROM projects").all()).toEqual([
      { id: "p1", name: "Unassigned", is_inbox: 1 },
    ]);
    expect(db.query("SELECT id, project_id FROM todos").all()).toEqual([
      { id: "t1", project_id: "p1" },
    ]);
  });

  test("turns each issue reference into an open todo with the issue attached and seen", () => {
    const db = dbAtVersion(3);
    insertProject(db, "p1", "Alpha");
    insertProject(db, "p2", "Beta");
    const snapshot = {
      identifier: "ABC-1",
      title: "Fix login",
      status: "In Progress",
      assignee: "Ada",
      fetchedAt: "2026-01-01T00:00:00.000Z",
    };
    insertRef(db, {
      id: "r1",
      projectId: "p1",
      kind: "issue",
      key: "ABC-1",
      description: "Login bug",
      snapshot,
      lastError: "rate-limited by Linear",
      retryNotBefore: "2026-01-02T00:10:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    // A newer reference to the same issue in another project: only the oldest is converted.
    insertRef(db, {
      id: "r2",
      projectId: "p2",
      kind: "issue",
      key: "ABC-1",
      description: "Duplicate",
      createdAt: "2026-01-03T00:00:00.000Z",
    });
    // Never loaded from Linear: the identifier becomes the title.
    insertRef(db, {
      id: "r3",
      projectId: "p2",
      kind: "issue",
      key: "XYZ-9",
      createdAt: "2026-01-04T00:00:00.000Z",
    });
    // Project references are dropped.
    insertRef(db, {
      id: "r4",
      projectId: "p1",
      kind: "project",
      key: "9f8e7d",
      description: "Roadmap",
      createdAt: "2026-01-05T00:00:00.000Z",
    });

    migrate(db);

    expect(
      db
        .query(
          "SELECT id, project_id, title, details, done, priority, created_at FROM todos ORDER BY seq",
        )
        .all(),
    ).toEqual([
      {
        id: "r1",
        project_id: "p1",
        title: "Fix login",
        details: "Login bug",
        done: 0,
        priority: "medium",
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "r3",
        project_id: "p2",
        title: "XYZ-9",
        details: null,
        done: 0,
        priority: "medium",
        created_at: "2026-01-04T00:00:00.000Z",
      },
    ]);
    expect(
      db
        .query(
          `SELECT todo_id, identifier, url, snapshot_fetched_at, last_error, last_attempt_at,
             retry_not_before FROM todo_linear_issues ORDER BY todo_id`,
        )
        .all(),
    ).toEqual([
      {
        todo_id: "r1",
        identifier: "ABC-1",
        url: "https://linear.app/acme/issue/abc-1",
        snapshot_fetched_at: "2026-01-01T00:00:00.000Z",
        last_error: "rate-limited by Linear",
        last_attempt_at: "2026-01-02T00:00:00.000Z",
        retry_not_before: "2026-01-02T00:10:00.000Z",
      },
      {
        todo_id: "r3",
        identifier: "XYZ-9",
        url: "https://linear.app/acme/issue/xyz-9",
        snapshot_fetched_at: null,
        last_error: null,
        last_attempt_at: null,
        retry_not_before: null,
      },
    ]);
    const snapshots = db
      .query<{ snapshot_json: string | null }, []>(
        "SELECT snapshot_json FROM todo_linear_issues ORDER BY todo_id",
      )
      .all()
      .map((row) =>
        row.snapshot_json === null ? null : (JSON.parse(row.snapshot_json) as unknown),
      );
    expect(snapshots[0]).toEqual({
      ...snapshot,
      url: "https://linear.app/acme/issue/abc-1",
      stateType: null,
      priority: null,
    });
    expect(snapshots[1]).toBeNull();
    expect(
      db.query("SELECT identifier, first_seen_at FROM linear_seen ORDER BY identifier").all(),
    ).toEqual([
      { identifier: "ABC-1", first_seen_at: "2026-01-01T00:00:00.000Z" },
      { identifier: "XYZ-9", first_seen_at: "2026-01-04T00:00:00.000Z" },
    ]);
    expect(db.query("SELECT name FROM sqlite_master WHERE name LIKE 'linear_refs%'").all()).toEqual(
      [],
    );
  });

  test("an issue can be attached to only one todo, and the row goes with its todo", () => {
    const db = openTestDb(makeTempDir());
    insertProject(db, "p1", "Alpha");
    for (const id of ["t1", "t2"]) {
      db.run(
        "INSERT INTO todos (id, project_id, title, created_at, updated_at) VALUES (?, 'p1', 'x', 't', 't')",
        [id],
      );
    }
    const attach = (todoId: string, identifier: string): void => {
      db.run(
        "INSERT INTO todo_linear_issues (todo_id, identifier, url, created_at, updated_at) VALUES (?, ?, 'u', 't', 't')",
        [todoId, identifier],
      );
    };
    attach("t1", "ABC-1");
    expect(() => {
      attach("t2", "ABC-1");
    }).toThrow(/UNIQUE/);
    expect(() => {
      attach("t1", "ABC-2");
    }).toThrow(/UNIQUE/);
    db.run("DELETE FROM todos WHERE id = 't1'");
    expect(db.query("SELECT count(*) AS n FROM todo_linear_issues").get()).toEqual({ n: 0 });
  });
});

describe("migrate with custom migrations", () => {
  test("applies only files numbered above user_version, in order", () => {
    const db = openTestDb(makeTempDir());
    const dir = migrationsDir({
      "001-initial.sql": "CREATE TABLE should_not_run (x INTEGER);",
      "003-third.sql": "CREATE TABLE should_not_run_either (x INTEGER);",
      "004-fourth.sql": "CREATE TABLE should_not_run_either (x INTEGER);",
      "005-fifth.sql": "CREATE TABLE should_not_run_either (x INTEGER);",
      "007-add-a.sql": "CREATE TABLE a (x INTEGER);",
      "011-add-b.sql": "CREATE TABLE b (x INTEGER);",
      "008-add-c.sql": "CREATE TABLE c (x INTEGER);",
      "README.md": "ignored",
    });
    migrate(db, dir);
    const tables = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE name IN ('a','b','c','should_not_run','should_not_run_either')",
      )
      .all()
      .map((row) => row.name)
      .sort();
    expect(tables).toEqual(["a", "b", "c"]);
    expect(userVersion(db)).toBe(11);
    migrate(db, dir);
    expect(userVersion(db)).toBe(11);
  });

  test("a failing migration rolls back and leaves user_version unchanged", () => {
    const db = openTestDb(makeTempDir());
    const dir = migrationsDir({
      "007-bad.sql": "CREATE TABLE half (x INTEGER); INSERT INTO missing_table VALUES (1);",
    });
    expect(() => {
      migrate(db, dir);
    }).toThrow();
    expect(userVersion(db)).toBe(6);
    expect(db.query("SELECT name FROM sqlite_master WHERE name = 'half'").all()).toEqual([]);
  });
});

describe("001-initial schema", () => {
  const insertProject = (db: ReturnType<typeof openTestDb>, id: string, key = id): void => {
    db.run(
      "INSERT INTO projects (id, name, name_key, created_at, updated_at) VALUES (?, ?, ?, 't', 't')",
      [id, id, key],
    );
  };

  test("enforces unique project name_key", () => {
    const db = openTestDb(makeTempDir());
    insertProject(db, "p1", "same");
    expect(() => {
      insertProject(db, "p2", "same");
    }).toThrow(/UNIQUE/);
  });

  test("rejects a todo for an unknown project (foreign keys on)", () => {
    const db = openTestDb(makeTempDir());
    expect(() =>
      db.run(
        "INSERT INTO todos (id, project_id, title, done, created_at, updated_at) VALUES ('t1', 'nope', 'x', 0, 't', 't')",
      ),
    ).toThrow(/FOREIGN KEY/);
  });

  test("cascades project deletion to every child table", () => {
    const db = openTestDb(makeTempDir());
    insertProject(db, "p1");
    db.run(
      "INSERT INTO todos (id, project_id, title, done, created_at, updated_at) VALUES ('t1', 'p1', 'x', 0, 't', 't')",
    );
    db.run(
      "INSERT INTO notes (id, project_id, kind, title, body, created_at, updated_at) VALUES ('n1', 'p1', 'note', 't', 'b', 't', 't')",
    );
    db.run(
      "INSERT INTO files (id, project_id, original_name, media_type, size_bytes, sha256, description, storage_key, created_at, updated_at) VALUES ('f1', 'p1', 'a.txt', 'text/plain', 1, 'abc', 'd', 'k1', 't', 't')",
    );
    db.run(
      "INSERT INTO links (id, project_id, url, title, description, created_at, updated_at) VALUES ('l1', 'p1', 'https://e.com', 't', 'd', 't', 't')",
    );
    db.run(
      "INSERT INTO todo_linear_issues (todo_id, identifier, url, created_at, updated_at) VALUES ('t1', 'ABC-1', 'u', 't', 't')",
    );
    db.run("DELETE FROM projects WHERE id = 'p1'");
    for (const table of ["todos", "notes", "files", "links", "todo_linear_issues"]) {
      expect(db.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });

  test("rejects an invalid note kind and a meeting date on a plain note", () => {
    const db = openTestDb(makeTempDir());
    insertProject(db, "p1");
    expect(() =>
      db.run(
        "INSERT INTO notes (id, project_id, kind, title, body, created_at, updated_at) VALUES ('n1', 'p1', 'memo', 't', 'b', 't', 't')",
      ),
    ).toThrow(/CHECK/);
    expect(() =>
      db.run(
        "INSERT INTO notes (id, project_id, kind, title, body, meeting_date, created_at, updated_at) VALUES ('n2', 'p1', 'note', 't', 'b', '2026-11-23', 't', 't')",
      ),
    ).toThrow(/CHECK/);
    db.run(
      "INSERT INTO notes (id, project_id, kind, title, body, meeting_date, created_at, updated_at) VALUES ('n3', 'p1', 'transcript', 't', 'b', '2026-11-23', 't', 't')",
    );
  });

  test("rejects zero-size files and duplicate storage keys", () => {
    const db = openTestDb(makeTempDir());
    insertProject(db, "p1");
    const insert = (id: string, size: number, key: string): void => {
      db.run(
        "INSERT INTO files (id, project_id, original_name, media_type, size_bytes, sha256, description, storage_key, created_at, updated_at) VALUES (?, 'p1', 'a', 'text/plain', ?, 'abc', 'd', ?, 't', 't')",
        [id, size, key],
      );
    };
    expect(() => {
      insert("f0", 0, "k0");
    }).toThrow(/CHECK/);
    insert("f1", 1, "k1");
    expect(() => {
      insert("f2", 1, "k1");
    }).toThrow(/UNIQUE/);
  });

  test("assigns increasing seq values for stable creation order", () => {
    const db = openTestDb(makeTempDir());
    insertProject(db, "p1");
    for (const id of ["t1", "t2", "t3"]) {
      db.run(
        "INSERT INTO todos (id, project_id, title, done, created_at, updated_at) VALUES (?, 'p1', 'x', 0, 't', 't')",
        [id],
      );
    }
    const seqs = db.query<{ seq: number }, []>("SELECT seq FROM todos ORDER BY seq").all();
    expect(seqs.map((r) => r.seq)).toEqual([1, 2, 3]);
  });
});
