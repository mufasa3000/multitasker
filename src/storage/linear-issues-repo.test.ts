import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { makeTempDir, openTestDb } from "../../test/helpers.ts";
import type { LinearIssueRecord } from "../domain/linear-issue.ts";
import type { LinearIssueSnapshot } from "../domain/types.ts";
import { openDatabase } from "./db.ts";
import { createLinearIssuesRepo } from "./linear-issues-repo.ts";
import { createProjectsRepo } from "./projects-repo.ts";
import { createTodosRepo } from "./todos-repo.ts";

const NOW = "2026-03-01T10:00:00.000Z";
const LATER = "2026-03-01T10:06:00.000Z";

const snapshot = (overrides: Partial<LinearIssueSnapshot> = {}): LinearIssueSnapshot => ({
  identifier: "ABC-1",
  url: "https://linear.app/acme/issue/ABC-1/fix-login",
  title: "Fix login",
  status: "In Progress",
  stateType: "started",
  assignee: "Ada",
  priority: "high",
  fetchedAt: NOW,
  ...overrides,
});

const record = (
  todoId: string,
  identifier: string,
  overrides: Partial<LinearIssueRecord> = {},
): LinearIssueRecord => ({
  todoId,
  identifier,
  url: `https://linear.app/acme/issue/${identifier.toLowerCase()}`,
  snapshot: null,
  lastError: null,
  lastAttemptAt: null,
  retryNotBefore: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

function setupIn(dir: string) {
  const db = openTestDb(dir);
  const projects = createProjectsRepo(db);
  projects.insert({
    id: "p1",
    name: "Alpha",
    description: null,
    isInbox: false,
    createdAt: NOW,
    updatedAt: NOW,
  });
  const todos = createTodosRepo(db);
  for (const [id, title, done] of [
    ["t1", "First", false],
    ["t2", "Second", false],
    ["t3", "Third", true],
  ] as const) {
    todos.insert({
      id,
      projectId: "p1",
      title,
      details: null,
      done,
      priority: "medium",
      linearIssue: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  return { db, todos, repo: createLinearIssuesRepo(db) };
}

const setup = () => setupIn(makeTempDir());

describe("linear issues repo: attached issues", () => {
  test("attach stores the issue and findByTodo reads it back, snapshot included", () => {
    const { repo } = setup();
    const stored = record("t1", "ABC-1", {
      snapshot: snapshot(),
      lastAttemptAt: NOW,
      retryNotBefore: LATER,
    });
    repo.attach(stored);
    expect(repo.findByTodo("t1")).toEqual(stored);
    expect(repo.findByTodo("t2")).toBeNull();
  });

  test("attach replaces the todo's previous issue", () => {
    const { repo } = setup();
    repo.attach(record("t1", "ABC-1", { snapshot: snapshot(), lastError: "x" }));
    repo.attach(record("t1", "ABC-2", { updatedAt: LATER }));
    expect(repo.findByTodo("t1")).toEqual(record("t1", "ABC-2", { updatedAt: LATER }));
    expect(repo.findOwner("ABC-1")).toBeNull();
  });

  test("an issue can be attached to one todo only", () => {
    const { repo } = setup();
    repo.attach(record("t1", "ABC-1"));
    expect(() => {
      repo.attach(record("t2", "ABC-1"));
    }).toThrow(/UNIQUE/);
  });

  test("findOwner names the todo and project the issue is attached to", () => {
    const { repo } = setup();
    repo.attach(record("t2", "ABC-1"));
    expect(repo.findOwner("ABC-1")).toEqual({
      todoId: "t2",
      todoTitle: "Second",
      projectName: "Alpha",
    });
    expect(repo.findOwner("ABC-9")).toBeNull();
  });

  test("detach removes the issue; deleting the todo does too", () => {
    const { repo, todos } = setup();
    repo.attach(record("t1", "ABC-1"));
    repo.attach(record("t2", "ABC-2"));
    repo.detach("t1");
    expect(repo.findByTodo("t1")).toBeNull();
    todos.delete("t2");
    expect(repo.findByTodo("t2")).toBeNull();
  });

  test("list returns every attached issue, or those of open todos, or of the given todos", () => {
    const { repo } = setup();
    repo.attach(record("t1", "ABC-1"));
    repo.attach(record("t2", "ABC-2"));
    repo.attach(record("t3", "ABC-3"));
    const ids = (filter: Parameters<typeof repo.list>[0]) =>
      repo.list(filter).map((r) => r.identifier);
    expect(ids({ todoIds: null, openOnly: false })).toEqual(["ABC-1", "ABC-2", "ABC-3"]);
    expect(ids({ todoIds: null, openOnly: true })).toEqual(["ABC-1", "ABC-2"]);
    expect(ids({ todoIds: ["t3", "t1"], openOnly: false })).toEqual(["ABC-1", "ABC-3"]);
    expect(ids({ todoIds: [], openOnly: false })).toEqual([]);
  });

  test("recordSuccess stores the snapshot and clears the error and Retry-After", () => {
    const { repo } = setup();
    repo.attach(
      record("t1", "ABC-1", { lastError: "x", lastAttemptAt: NOW, retryNotBefore: LATER }),
    );
    repo.recordSuccess("t1", snapshot({ fetchedAt: LATER }), LATER);
    expect(repo.findByTodo("t1")).toEqual(
      record("t1", "ABC-1", { snapshot: snapshot({ fetchedAt: LATER }), lastAttemptAt: LATER }),
    );
  });

  test("recordFailure keeps the last snapshot and stores the reason and Retry-After", () => {
    const { repo } = setup();
    repo.attach(record("t1", "ABC-1", { snapshot: snapshot(), lastAttemptAt: NOW }));
    repo.recordFailure("t1", "rate-limited by Linear", LATER, "2026-03-01T10:30:00.000Z");
    expect(repo.findByTodo("t1")).toEqual(
      record("t1", "ABC-1", {
        snapshot: snapshot(),
        lastError: "rate-limited by Linear",
        lastAttemptAt: LATER,
        retryNotBefore: "2026-03-01T10:30:00.000Z",
      }),
    );
  });
});

describe("linear issues repo: seen identifiers and app state", () => {
  test("markSeen records an identifier once, keeping the first time", () => {
    const { repo, db } = setup();
    expect(repo.isSeen("ABC-1")).toBe(false);
    repo.markSeen("ABC-1", NOW);
    repo.markSeen("ABC-1", LATER);
    expect(repo.isSeen("ABC-1")).toBe(true);
    expect(db.query("SELECT identifier, first_seen_at FROM linear_seen").all()).toEqual([
      { identifier: "ABC-1", first_seen_at: NOW },
    ]);
  });

  test("seen identifiers survive deleting the todo", () => {
    const { repo, todos } = setup();
    repo.attach(record("t1", "ABC-1"));
    repo.markSeen("ABC-1", NOW);
    todos.delete("t1");
    expect(repo.isSeen("ABC-1")).toBe(true);
  });

  test("getState / setState store strings; null removes the key", () => {
    const { repo } = setup();
    expect(repo.getState("linear_import_error")).toBeNull();
    repo.setState("linear_import_error", "boom");
    repo.setState("linear_import_error", "again");
    expect(repo.getState("linear_import_error")).toBe("again");
    repo.setState("linear_import_error", null);
    expect(repo.getState("linear_import_error")).toBeNull();
  });

  test("transaction commits on success and rolls back on throw", () => {
    const { repo } = setup();
    expect(() =>
      repo.transaction(() => {
        repo.markSeen("ABC-1", NOW);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(repo.isSeen("ABC-1")).toBe(false);
    repo.transaction(() => {
      repo.markSeen("ABC-2", NOW);
    });
    expect(repo.isSeen("ABC-2")).toBe(true);
  });

  test("a second connection sees committed writes and waits for the write lock", () => {
    const dir = makeTempDir();
    const { repo } = setupIn(dir);
    const other = openDatabase(join(dir, "test.db"));
    const otherRepo = createLinearIssuesRepo(other);
    repo.transaction(() => {
      repo.attach(record("t1", "ABC-1"));
      repo.markSeen("ABC-1", NOW);
    });
    expect(otherRepo.findByTodo("t1")).toEqual(record("t1", "ABC-1"));
    expect(otherRepo.isSeen("ABC-1")).toBe(true);
    other.run("PRAGMA busy_timeout = 0");
    repo.transaction(() => {
      expect(() => {
        otherRepo.transaction(() => {
          otherRepo.markSeen("ABC-2", NOW);
        });
      }).toThrow(/locked|busy/i);
    });
    expect(otherRepo.isSeen("ABC-2")).toBe(false);
    other.close();
  });

  test("rejects stored snapshots that do not have the snapshot shape", () => {
    const { repo, db } = setup();
    repo.attach(record("t1", "ABC-1"));
    db.run("UPDATE todo_linear_issues SET snapshot_json = '{\"title\":1}'");
    expect(() => repo.findByTodo("t1")).toThrow();
  });
});
