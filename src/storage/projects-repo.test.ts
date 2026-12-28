import { describe, expect, test } from "bun:test";
import { makeTempDir, openTestDb } from "../../test/helpers.ts";
import type { Project } from "../domain/types.ts";
import { createProjectsRepo } from "./projects-repo.ts";

const project = (id: string, name: string, description: string | null = null): Project => ({
  id,
  name,
  description,
  isInbox: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

function setup() {
  const db = openTestDb(makeTempDir());
  return { db, repo: createProjectsRepo(db) };
}

describe("projects repo", () => {
  test("inserts and finds a project, mapping columns to the domain shape", () => {
    const { repo } = setup();
    repo.insert(project("p1", "Alpha", "desc"));
    expect(repo.find("p1")).toEqual(project("p1", "Alpha", "desc"));
    expect(repo.find("missing")).toBeNull();
  });

  test("the Unassigned inbox exists from the start", () => {
    const { repo } = setup();
    expect(repo.findInbox()).toMatchObject({
      id: "inbox",
      name: "Unassigned",
      description: null,
      isInbox: true,
    });
    expect(repo.find("inbox")).toEqual(repo.findInbox());
    expect(repo.list().map((p) => [p.id, p.isInbox])).toEqual([["inbox", true]]);
  });

  test("lists the inbox first, then alphabetically ignoring case", () => {
    const { repo } = setup();
    repo.insert(project("p1", "beta"));
    repo.insert(project("p2", "Alpha"));
    repo.insert(project("p3", "zeta"));
    expect(repo.list().map((p) => p.name)).toEqual(["Unassigned", "Alpha", "beta", "zeta"]);
  });

  test("lists alphabetically ignoring case with open and done todo counts", () => {
    const { db, repo } = setup();
    repo.insert(project("p1", "beta"));
    repo.insert(project("p2", "Alpha"));
    repo.insert(project("p3", "gamma"));
    const now = "2026-01-01T00:00:00.000Z";
    const addTodo = db.prepare(
      "INSERT INTO todos (id, project_id, title, done, created_at, updated_at) VALUES (?, ?, 't', ?, ?, ?)",
    );
    addTodo.run("t1", "p2", 0, now, now);
    addTodo.run("t2", "p2", 0, now, now);
    addTodo.run("t3", "p2", 1, now, now);
    const list = repo.list().filter((p) => !p.isInbox);
    expect(list.map((p) => p.name)).toEqual(["Alpha", "beta", "gamma"]);
    expect(list[0]).toMatchObject({ openTodoCount: 2, doneTodoCount: 1 });
    expect(list[1]).toMatchObject({ openTodoCount: 0, doneTodoCount: 0 });
  });

  test("counts open high-priority todos per project (AC-15.1)", () => {
    const { db, repo } = setup();
    repo.insert(project("p1", "Alpha"));
    const now = "2026-01-01T00:00:00.000Z";
    const addTodo = db.prepare(
      "INSERT INTO todos (id, project_id, title, done, priority, created_at, updated_at) VALUES (?, 'p1', 't', ?, ?, ?, ?)",
    );
    addTodo.run("t1", 0, "high", now, now);
    addTodo.run("t2", 1, "high", now, now);
    addTodo.run("t3", 0, "medium", now, now);
    addTodo.run("t4", 0, "high", now, now);
    expect(repo.list().find((p) => p.id === "p1")).toMatchObject({
      openTodoCount: 3,
      doneTodoCount: 1,
      highPriorityOpenCount: 2,
    });
  });

  test("nameTaken compares case-insensitively and can exclude one project", () => {
    const { repo } = setup();
    repo.insert(project("p1", "Website relaunch"));
    expect(repo.nameTaken("WEBSITE RELAUNCH")).toBe(true);
    expect(repo.nameTaken("WEBSITE RELAUNCH", "p1")).toBe(false);
    expect(repo.nameTaken("Other")).toBe(false);
  });

  test("update rewrites name and description; delete cascades todos", () => {
    const { db, repo } = setup();
    repo.insert(project("p1", "Alpha"));
    const now = "2026-01-01T00:00:00.000Z";
    db.run(
      `INSERT INTO todos (id, project_id, title, created_at, updated_at) VALUES ('t1', 'p1', 't', '${now}', '${now}')`,
    );
    repo.update({ ...project("p1", "Renamed", "new"), updatedAt: "2026-02-01T00:00:00.000Z" });
    expect(repo.find("p1")).toMatchObject({ name: "Renamed", description: "new" });
    repo.delete("p1");
    expect(repo.find("p1")).toBeNull();
    expect(db.query("SELECT count(*) AS n FROM todos").get()).toEqual({ n: 0 });
  });

  test("listStorageKeys returns the stored file keys of a project", () => {
    const { db, repo } = setup();
    repo.insert(project("p1", "Alpha"));
    const now = "2026-01-01T00:00:00.000Z";
    db.run(
      `INSERT INTO files (id, project_id, original_name, size_bytes, sha256, description, storage_key, created_at, updated_at)
       VALUES ('f1', 'p1', 'a.txt', 1, 'x', 'd', 'key1', '${now}', '${now}')`,
    );
    expect(repo.listStorageKeys("p1")).toEqual(["key1"]);
    expect(repo.listStorageKeys("other")).toEqual([]);
  });

  test("transaction commits on success and rolls back on throw", () => {
    const { repo } = setup();
    repo.transaction(() => {
      repo.insert(project("p1", "Alpha"));
    });
    expect(() =>
      repo.transaction(() => {
        repo.insert(project("p2", "Beta"));
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(repo.find("p1")).not.toBeNull();
    expect(repo.find("p2")).toBeNull();
  });
});
