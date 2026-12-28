import { describe, expect, test } from "bun:test";
import { makeTempDir, openTestDb } from "../../test/helpers.ts";
import type { LinearIssueSnapshot, Todo, TodoPriority } from "../domain/types.ts";
import { createLinearIssuesRepo } from "./linear-issues-repo.ts";
import { createProjectsRepo } from "./projects-repo.ts";
import { createTodosRepo } from "./todos-repo.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const todo = (
  id: string,
  projectId: string,
  title: string,
  done = false,
  priority: TodoPriority = "medium",
): Todo => ({
  id,
  projectId,
  title,
  details: null,
  done,
  priority,
  linearIssue: null,
  createdAt: NOW,
  updatedAt: NOW,
});

const project = (id: string, name: string) => ({
  id,
  name,
  description: null,
  isInbox: false,
  createdAt: NOW,
  updatedAt: NOW,
});

function setup({ linearConfigured = false }: { linearConfigured?: boolean } = {}) {
  const db = openTestDb(makeTempDir());
  const projects = createProjectsRepo(db);
  projects.insert(project("p1", "P"));
  projects.insert(project("p2", "Q"));
  const repo = createTodosRepo(db, { linearConfigured: () => linearConfigured });
  return { db, repo, issues: createLinearIssuesRepo(db) };
}

describe("todos repo", () => {
  test("lists open todos in creation order, then done todos in creation order", () => {
    const { repo } = setup();
    repo.insert(todo("a", "p1", "A"));
    repo.insert(todo("d", "p1", "D", true));
    repo.insert(todo("b", "p1", "B"));
    repo.insert(todo("c", "p1", "C"));
    expect(repo.list("p1").map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  });

  test("update changes fields and keeps creation position", () => {
    const { repo } = setup();
    repo.insert(todo("a", "p1", "A"));
    repo.insert(todo("b", "p1", "B"));
    repo.update({ ...todo("a", "p1", "A2", true), details: "x" });
    expect(repo.find("a")).toMatchObject({ title: "A2", details: "x", done: true });
    repo.update(todo("a", "p1", "A2", false));
    expect(repo.list("p1").map((t) => t.id)).toEqual(["a", "b"]);
  });

  test("find returns null for unknown ids; delete removes; projectExists reports", () => {
    const { repo } = setup();
    repo.insert(todo("a", "p1", "A"));
    expect(repo.find("zzz")).toBeNull();
    repo.delete("a");
    expect(repo.find("a")).toBeNull();
    expect(repo.projectExists("p1")).toBe(true);
    expect(repo.projectExists("nope")).toBe(false);
  });

  test("orders open todos high, medium, low, then creation order; done todos the same way (AC-12.4)", () => {
    const { repo } = setup();
    repo.insert(todo("low1", "p1", "L1", false, "low"));
    repo.insert(todo("high-done", "p1", "HD", true, "high"));
    repo.insert(todo("med1", "p1", "M1", false, "medium"));
    repo.insert(todo("high1", "p1", "H1", false, "high"));
    repo.insert(todo("low-done", "p1", "LD", true, "low"));
    repo.insert(todo("med2", "p1", "M2", false, "medium"));
    expect(repo.list("p1").map((t) => t.id)).toEqual([
      "high1",
      "med1",
      "med2",
      "low1",
      "high-done",
      "low-done",
    ]);
  });

  test("stores and updates priority", () => {
    const { repo } = setup();
    repo.insert(todo("a", "p1", "A", false, "high"));
    expect(repo.find("a")?.priority).toBe("high");
    repo.update(todo("a", "p1", "A", false, "low"));
    expect(repo.find("a")?.priority).toBe("low");
  });

  test("listAcross returns todos of every project with the project name, priority-ordered", () => {
    const { repo } = setup();
    repo.insert(todo("a", "p1", "A", false, "low"));
    repo.insert(todo("b", "p2", "B", false, "high"));
    repo.insert(todo("c", "p1", "C", false, "high"));
    repo.insert(todo("d", "p2", "D", true, "high"));
    const all = repo.listAcross({ projectIds: null, includeDone: true });
    expect(all.map((t) => [t.id, t.projectName])).toEqual([
      ["b", "Q"],
      ["c", "P"],
      ["a", "P"],
      ["d", "Q"],
    ]);
    expect(all[0]).toMatchObject({ projectId: "p2", title: "B", priority: "high", done: false });
  });

  test("listAcross filters by project and leaves out done todos when asked", () => {
    const { repo } = setup();
    repo.insert(todo("a", "p1", "A"));
    repo.insert(todo("b", "p2", "B"));
    repo.insert(todo("c", "p2", "C", true));
    expect(repo.listAcross({ projectIds: ["p2"], includeDone: true }).map((t) => t.id)).toEqual([
      "b",
      "c",
    ]);
    expect(repo.listAcross({ projectIds: ["p2"], includeDone: false }).map((t) => t.id)).toEqual([
      "b",
    ]);
    expect(
      repo.listAcross({ projectIds: ["p1", "p2"], includeDone: false }).map((t) => t.id),
    ).toEqual(["a", "b"]);
    expect(repo.listAcross({ projectIds: [], includeDone: true })).toEqual([]);
  });

  test("update moves a todo to another project", () => {
    const { repo } = setup();
    repo.insert(todo("a", "p1", "A"));
    repo.update({ ...todo("a", "p2", "A"), updatedAt: "2026-02-01T00:00:00.000Z" });
    expect(repo.find("a")).toMatchObject({
      projectId: "p2",
      updatedAt: "2026-02-01T00:00:00.000Z",
    });
    expect(repo.list("p1")).toEqual([]);
    expect(repo.list("p2").map((t) => t.id)).toEqual(["a"]);
  });

  describe("attached Linear issue", () => {
    const snapshot: LinearIssueSnapshot = {
      identifier: "ABC-1",
      url: "https://linear.app/acme/issue/ABC-1/fix-login",
      title: "Fix login",
      status: "In Progress",
      stateType: "started",
      assignee: "Ada",
      priority: "high",
      fetchedAt: NOW,
    };
    const attach = (
      issues: ReturnType<typeof setup>["issues"],
      todoId: string,
      identifier: string,
      fields: { snapshot?: LinearIssueSnapshot; lastError?: string } = {},
    ) => {
      issues.attach({
        todoId,
        identifier,
        url: `https://linear.app/acme/issue/${identifier}`,
        snapshot: fields.snapshot ?? null,
        lastError: fields.lastError ?? null,
        lastAttemptAt: fields.snapshot === undefined && fields.lastError === undefined ? null : NOW,
        retryNotBefore: null,
        createdAt: NOW,
        updatedAt: NOW,
      });
    };

    test("todos without an issue carry null", () => {
      const { repo } = setup({ linearConfigured: true });
      repo.insert(todo("a", "p1", "A"));
      expect(repo.find("a")?.linearIssue).toBeNull();
    });

    test("find, list and listAcross carry the cached issue with its state", () => {
      const { repo, issues } = setup({ linearConfigured: true });
      repo.insert(todo("a", "p1", "A"));
      repo.insert(todo("b", "p1", "B"));
      repo.insert(todo("c", "p1", "C"));
      repo.insert(todo("d", "p2", "D"));
      attach(issues, "a", "ABC-1", { snapshot });
      attach(issues, "b", "ABC-2", { snapshot, lastError: "rate-limited by Linear" });
      attach(issues, "c", "ABC-3", { lastError: "not found in Linear (or no access)" });
      attach(issues, "d", "ABC-4");
      expect(repo.find("a")?.linearIssue).toEqual({
        identifier: "ABC-1",
        url: "https://linear.app/acme/issue/ABC-1",
        snapshot,
        state: "fresh",
        reason: null,
      });
      expect(
        repo.list("p1").map((t) => [t.id, t.linearIssue?.state, t.linearIssue?.reason]),
      ).toEqual([
        ["a", "fresh", null],
        ["b", "stale", "rate-limited by Linear"],
        ["c", "couldnt_load", "not found in Linear (or no access)"],
      ]);
      expect(
        repo
          .listAcross({ projectIds: null, includeDone: true })
          .map((t) => [t.id, t.linearIssue?.identifier, t.linearIssue?.state]),
      ).toEqual([
        ["a", "ABC-1", "fresh"],
        ["b", "ABC-2", "stale"],
        ["c", "ABC-3", "couldnt_load"],
        ["d", "ABC-4", "couldnt_load"],
      ]);
    });

    test("without a Linear reader the issue is not configured, cached values kept", () => {
      const { repo, issues } = setup();
      repo.insert(todo("a", "p1", "A"));
      attach(issues, "a", "ABC-1", { snapshot });
      expect(repo.find("a")?.linearIssue).toMatchObject({
        snapshot,
        state: "not_configured",
        reason: "Linear not configured",
      });
    });
  });
});
