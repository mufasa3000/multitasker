import { describe, expect, spyOn, test } from "bun:test";
import { fakeLinearReader, linearIssue } from "../../test/fake-linear.ts";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { DomainError, type DomainErrorCode } from "../domain/errors.ts";
import { LinearFetchError, type LinearReader } from "../sources/linear/types.ts";
import { createLinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createTodosRepo } from "../storage/todos-repo.ts";
import { createProjectsService } from "./projects.ts";
import { createTodosService } from "./todos.ts";

const NOW = "2026-03-01T10:00:00.000Z";

function setup(reader: LinearReader | null = null, opts: { timeoutMs?: number } = {}) {
  const dir = makeTempDir();
  const db = openTestDb(dir);
  const clock = fixedClock("2026-03-01T10:00:00.000Z");
  const ids = sequentialIds("x");
  const projectsRepo = createProjectsRepo(db);
  const projects = createProjectsService({
    repo: projectsRepo,
    files: {
      save: () => Promise.reject(new Error("unused")),
      read: () => Promise.reject(new Error("unused")),
      remove: () => Promise.resolve(),
      exists: () => Promise.resolve(false),
    },
    ids,
    clock,
  });
  const issues = createLinearIssuesRepo(db);
  const todos = createTodosService({
    repo: createTodosRepo(db, { linearConfigured: () => reader !== null }),
    issues,
    ids,
    clock,
    reader: () => reader,
    timeoutMs: opts.timeoutMs ?? 5_000,
  });
  const project = projects.create({ name: "Alpha" });
  return { db, clock, projects, todos, project, issues };
}

const expectDomainError = (fn: () => unknown, code: DomainErrorCode, message?: string) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe(code);
    if (message !== undefined) expect((error as DomainError).message).toBe(message);
    return;
  }
  throw new Error("expected a DomainError");
};

describe("todos service", () => {
  test("create adds an open todo with trimmed title and null details (AC-2.1)", () => {
    const { todos, project } = setup();
    const todo = todos.create(project.id, { title: "  Draft release notes " });
    expect(todo).toMatchObject({
      projectId: project.id,
      title: "Draft release notes",
      details: null,
      done: false,
      linearIssue: null,
      createdAt: "2026-03-01T10:00:00.000Z",
    });
    expect(todos.list(project.id)).toEqual([todo]);
  });

  test("create rejects empty titles and unknown projects (AC-2.2, AC-4.3)", () => {
    const { todos, project } = setup();
    expectDomainError(
      () => todos.create(project.id, { title: "  " }),
      "validation",
      "title is required",
    );
    expectDomainError(
      () => todos.create("nope", { title: "x" }),
      "not_found",
      'No project with ID "nope"',
    );
    expect(todos.list(project.id)).toEqual([]);
  });

  test("update applies only supplied fields (AC-4.2, AC-2.5)", () => {
    const { todos, project, clock } = setup();
    const todo = todos.create(project.id, { title: "A", details: "line1\nline2" });
    clock.advance(5000);
    const renamed = todos.update(todo.id, { title: "B" });
    expect(renamed).toMatchObject({ title: "B", details: "line1\nline2", done: false });
    expect(renamed.updatedAt).toBe("2026-03-01T10:00:05.000Z");
    expect(todos.update(todo.id, { details: "" }).details).toBeNull();
    expect(todos.update(todo.id, { done: true })).toMatchObject({ title: "B", done: true });
  });

  test("update rejects an empty title and leaves the todo unchanged", () => {
    const { todos, project } = setup();
    const todo = todos.create(project.id, { title: "A" });
    expectDomainError(
      () => todos.update(todo.id, { title: " " }),
      "validation",
      "title is required",
    );
    expect(todos.get(todo.id).title).toBe("A");
  });

  test("toggle flips done and back (AC-2.3)", () => {
    const { todos, project } = setup();
    const todo = todos.create(project.id, { title: "A" });
    expect(todos.toggle(todo.id).done).toBe(true);
    expect(todos.toggle(todo.id).done).toBe(false);
  });

  test("open todos come first in creation order, then done (AC-2.7)", () => {
    const { todos, project } = setup();
    const a = todos.create(project.id, { title: "A" });
    const d = todos.create(project.id, { title: "D" });
    const b = todos.create(project.id, { title: "B" });
    const c = todos.create(project.id, { title: "C" });
    todos.toggle(d.id);
    expect(todos.list(project.id).map((t) => t.id)).toEqual([a.id, b.id, c.id, d.id]);
  });

  test("toggling a done todo back restores its creation-order position (AC-2.4)", () => {
    const { todos, project } = setup();
    const a = todos.create(project.id, { title: "A" });
    const b = todos.create(project.id, { title: "B" });
    const c = todos.create(project.id, { title: "C" });
    todos.toggle(b.id);
    expect(todos.list(project.id).map((t) => t.id)).toEqual([a.id, c.id, b.id]);
    todos.toggle(b.id);
    expect(todos.list(project.id).map((t) => t.id)).toEqual([a.id, b.id, c.id]);
  });

  test("remove deletes the todo (AC-2.6)", () => {
    const { todos, project } = setup();
    const todo = todos.create(project.id, { title: "A" });
    todos.remove(todo.id);
    expect(todos.list(project.id)).toEqual([]);
  });

  test("unknown ids are not_found; list of unknown project is not_found", () => {
    const { todos } = setup();
    expectDomainError(() => todos.get("nope"), "not_found", 'No todo with ID "nope"');
    expectDomainError(() => todos.update("nope", { title: "x" }), "not_found");
    expectDomainError(() => todos.toggle("nope"), "not_found");
    expectDomainError(() => {
      todos.remove("nope");
    }, "not_found");
    expectDomainError(() => todos.list("nope"), "not_found");
  });

  test("project summary counts reflect open and done todos", () => {
    const { todos, projects, project } = setup();
    const a = todos.create(project.id, { title: "A" });
    todos.create(project.id, { title: "B" });
    todos.toggle(a.id);
    expect(projects.list().find((p) => p.id === project.id)).toMatchObject({
      openTodoCount: 1,
      doneTodoCount: 1,
    });
  });

  test("create defaults priority to medium and accepts a chosen one (AC-12.1, AC-12.2)", () => {
    const { todos, project } = setup();
    expect(todos.create(project.id, { title: "A" }).priority).toBe("medium");
    const high = todos.create(project.id, { title: "B", priority: "high" });
    expect(high.priority).toBe("high");
    expect(todos.get(high.id).priority).toBe("high");
  });

  test("update changes only the priority when only priority is supplied (AC-12.3)", () => {
    const { todos, project } = setup();
    const todo = todos.create(project.id, { title: "A", details: "d" });
    expect(todos.update(todo.id, { priority: "low" })).toMatchObject({
      title: "A",
      details: "d",
      done: false,
      priority: "low",
    });
    expect(todos.update(todo.id, { title: "B" }).priority).toBe("low");
  });

  test("an unknown priority is rejected and nothing changes (AC-12.5)", () => {
    const { todos, project } = setup();
    expectDomainError(
      () => todos.create(project.id, { title: "A", priority: "urgent" }),
      "validation",
      "priority must be low, medium or high",
    );
    expect(todos.list(project.id)).toEqual([]);
    const todo = todos.create(project.id, { title: "A", priority: "high" });
    expectDomainError(
      () => todos.update(todo.id, { priority: "urgent" }),
      "validation",
      "priority must be low, medium or high",
    );
    expect(todos.get(todo.id).priority).toBe("high");
  });

  test("lists by priority, then creation order (AC-12.4)", () => {
    const { todos, project } = setup();
    const low = todos.create(project.id, { title: "L", priority: "low" });
    const high = todos.create(project.id, { title: "H", priority: "high" });
    const medium = todos.create(project.id, { title: "M" });
    expect(todos.list(project.id).map((t) => t.id)).toEqual([high.id, medium.id, low.id]);
  });

  test("listAcross lists every project's todos priority-ordered with project names (AC-13.1)", () => {
    const { todos, projects, project } = setup();
    const beta = projects.create({ name: "Beta" });
    const a = todos.create(project.id, { title: "A", priority: "low" });
    const b = todos.create(beta.id, { title: "B", priority: "high" });
    const c = todos.create(project.id, { title: "C" });
    const d = todos.create(beta.id, { title: "D", priority: "high" });
    todos.toggle(d.id);
    expect(todos.listAcross().map((t) => [t.title, t.projectName])).toEqual([
      ["B", "Beta"],
      ["C", "Alpha"],
      ["A", "Alpha"],
      ["D", "Beta"],
    ]);
    expect(todos.listAcross({ includeDone: false }).map((t) => t.id)).toEqual([b.id, c.id, a.id]);
    expect(todos.listAcross({ projectIds: [beta.id] }).map((t) => t.id)).toEqual([b.id, d.id]);
    expect(todos.listAcross({ projectIds: [] }).map((t) => t.id)).toEqual([b.id, c.id, a.id, d.id]);
  });

  test("listAcross with an unknown project ID is not_found", () => {
    const { todos, project } = setup();
    expectDomainError(
      () => todos.listAcross({ projectIds: [project.id, "nope"] }),
      "not_found",
      'No project with ID "nope"',
    );
  });

  test("project summaries count open high-priority todos", () => {
    const { todos, projects, project } = setup();
    todos.create(project.id, { title: "A", priority: "high" });
    const done = todos.create(project.id, { title: "B", priority: "high" });
    todos.create(project.id, { title: "C" });
    todos.toggle(done.id);
    expect(projects.list().find((p) => p.id === project.id)).toMatchObject({
      openTodoCount: 2,
      highPriorityOpenCount: 1,
    });
  });

  test("every write runs inside BEGIN IMMEDIATE ... COMMIT", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-1": linearIssue("ABC-1") } });
    const { db, todos, project, projects } = setup(fake.reader);
    const other = projects.create({ name: "Beta" });
    const run = spyOn(db, "run");
    const todo = todos.create(project.id, { title: "A" });
    todos.update(todo.id, { title: "B" });
    todos.toggle(todo.id);
    todos.move(todo.id, other.id);
    // attach: one transaction to attach, one to store the fetch
    await todos.attachIssue(todo.id, "https://linear.app/acme/issue/ABC-1");
    todos.detachIssue(todo.id);
    todos.remove(todo.id);
    const statements = run.mock.calls.map((call) => call[0]);
    expect(statements.filter((s) => s === "BEGIN IMMEDIATE")).toHaveLength(8);
    expect(statements.filter((s) => s === "COMMIT")).toHaveLength(8);
  });
});

describe("todos service: move", () => {
  test("moves a todo to another project and bumps updatedAt", () => {
    const { todos, projects, project, clock } = setup();
    const beta = projects.create({ name: "Beta" });
    const todo = todos.create(project.id, { title: "A", details: "d", priority: "high" });
    clock.advance(1_000);
    const moved = todos.move(todo.id, beta.id);
    expect(moved).toEqual({
      ...todo,
      projectId: beta.id,
      updatedAt: "2026-03-01T10:00:01.000Z",
    });
    expect(todos.get(todo.id)).toEqual(moved);
    expect(todos.list(project.id)).toEqual([]);
    expect(todos.list(beta.id)).toEqual([moved]);
  });

  test("moves a todo into and out of the inbox, keeping its Linear issue", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-1": linearIssue("ABC-1") } });
    const { todos, projects, project } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    const attached = await todos.attachIssue(todo.id, "https://linear.app/acme/issue/ABC-1");
    const inbox = projects.inbox();
    expect(todos.move(todo.id, inbox.id)).toMatchObject({
      projectId: inbox.id,
      linearIssue: attached.linearIssue,
    });
    expect(todos.move(todo.id, project.id).projectId).toBe(project.id);
  });

  test("an unknown todo or project is not_found and nothing changes", () => {
    const { todos, project } = setup();
    const todo = todos.create(project.id, { title: "A" });
    expectDomainError(() => todos.move("nope", project.id), "not_found", 'No todo with ID "nope"');
    expectDomainError(() => todos.move(todo.id, "nope"), "not_found", 'No project with ID "nope"');
    expect(todos.get(todo.id).projectId).toBe(project.id);
  });
});

describe("todos service: Linear issue", () => {
  const ISSUE_URL = "https://linear.app/acme/issue/abc-123/fix-login";
  const NOT_AN_ISSUE =
    "URL must be a Linear issue URL (https://linear.app/<workspace>/issue/ABC-123)";
  const rejection = (promise: Promise<unknown>) => promise.catch((caught: unknown) => caught);

  test("attaches an issue by URL, fetches it once and records it as seen", async () => {
    const snapshot = linearIssue("ABC-123", { title: "Fix login", priority: "high" });
    const fake = fakeLinearReader({ issues: { "ABC-123": snapshot } });
    const { todos, project, issues, clock } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "Login" });
    clock.advance(1_000);
    const attached = await todos.attachIssue(todo.id, `  ${ISSUE_URL} `);
    const later = clock.now().toISOString();
    expect(attached).toEqual({
      ...todo,
      updatedAt: later,
      linearIssue: {
        identifier: "ABC-123",
        url: ISSUE_URL,
        snapshot: { ...snapshot, fetchedAt: later },
        state: "fresh",
        reason: null,
      },
    });
    expect(fake.calls).toEqual(["getIssue:ABC-123"]);
    expect(todos.get(todo.id)).toEqual(attached);
    expect(todos.list(project.id)).toEqual([attached]);
    expect(issues.isSeen("ABC-123")).toBe(true);
  });

  test("rejects a Linear project URL with an issue-only message, without fetching", async () => {
    const fake = fakeLinearReader();
    const { todos, project, issues } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    const error = await rejection(
      todos.attachIssue(todo.id, "https://linear.app/acme/project/website-relaunch-9f8e7d"),
    );
    expect(error).toBeInstanceOf(DomainError);
    expect(error).toMatchObject({
      code: "validation",
      message: "Only Linear issue URLs can be attached to a todo",
      field: "url",
    });
    expect(fake.calls).toEqual([]);
    expect(todos.get(todo.id).linearIssue).toBeNull();
    expect(issues.isSeen("9F8E7D")).toBe(false);
  });

  test("rejects URLs that are not Linear issue URLs, and an empty URL", async () => {
    const fake = fakeLinearReader();
    const { todos, project } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    for (const url of [
      "https://example.com/issue/ABC-1",
      "https://linear.app/acme/team/ENG",
      "not a url",
    ]) {
      expect(await rejection(todos.attachIssue(todo.id, url))).toMatchObject({
        code: "validation",
        message: NOT_AN_ISSUE,
        field: "url",
      });
    }
    for (const url of ["", "  ", undefined]) {
      expect(await rejection(todos.attachIssue(todo.id, url))).toMatchObject({
        code: "validation",
        message: "URL is required",
        field: "url",
      });
    }
    expect(fake.calls).toEqual([]);
  });

  test("an issue attached to another todo is a conflict naming that todo and project", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-123": linearIssue("ABC-123") } });
    const { todos, projects, project } = setup(fake.reader);
    const beta = projects.create({ name: "Beta" });
    const first = todos.create(project.id, { title: "First" });
    const second = todos.create(beta.id, { title: "Second" });
    await todos.attachIssue(first.id, ISSUE_URL);
    const error = await rejection(
      todos.attachIssue(second.id, "https://linear.app/other/issue/ABC-123"),
    );
    expect(error).toMatchObject({
      code: "conflict",
      message: "ABC-123 is already attached to “First” in Alpha",
      field: "url",
    });
    expect(todos.get(second.id).linearIssue).toBeNull();
    expect(fake.calls).toEqual(["getIssue:ABC-123"]);
  });

  test("attaching the todo's own issue again changes nothing and does not fetch", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-123": linearIssue("ABC-123") } });
    const { todos, project, clock } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    const attached = await todos.attachIssue(todo.id, ISSUE_URL);
    clock.advance(60_000);
    expect(await todos.attachIssue(todo.id, "https://linear.app/acme/issue/ABC-123")).toEqual(
      attached,
    );
    expect(fake.calls).toEqual(["getIssue:ABC-123"]);
  });

  test("a different URL replaces the issue; the old one is free again and stays seen", async () => {
    const fake = fakeLinearReader({
      issues: { "ABC-1": linearIssue("ABC-1"), "ABC-2": linearIssue("ABC-2") },
    });
    const { todos, project, issues } = setup(fake.reader);
    const a = todos.create(project.id, { title: "A" });
    const b = todos.create(project.id, { title: "B" });
    await todos.attachIssue(a.id, "https://linear.app/acme/issue/ABC-1");
    const replaced = await todos.attachIssue(a.id, "https://linear.app/acme/issue/ABC-2");
    expect(replaced.linearIssue).toMatchObject({
      identifier: "ABC-2",
      state: "fresh",
      snapshot: { identifier: "ABC-2" },
    });
    expect(
      (await todos.attachIssue(b.id, "https://linear.app/acme/issue/ABC-1")).linearIssue,
    ).toMatchObject({ identifier: "ABC-1" });
    expect(issues.isSeen("ABC-1")).toBe(true);
    expect(issues.isSeen("ABC-2")).toBe(true);
    expect(fake.calls).toEqual(["getIssue:ABC-1", "getIssue:ABC-2", "getIssue:ABC-1"]);
  });

  test("detach removes the issue but keeps it seen; detaching twice is harmless", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-123": linearIssue("ABC-123") } });
    const { todos, project, issues, clock } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    await todos.attachIssue(todo.id, ISSUE_URL);
    clock.advance(1_000);
    const detached = todos.detachIssue(todo.id);
    expect(detached).toEqual({ ...todo, updatedAt: "2026-03-01T10:00:01.000Z" });
    expect(todos.get(todo.id).linearIssue).toBeNull();
    expect(issues.isSeen("ABC-123")).toBe(true);
    expect(todos.detachIssue(todo.id).linearIssue).toBeNull();
    expectDomainError(() => todos.detachIssue("nope"), "not_found");
  });

  test("deleting the todo frees the issue but keeps it seen", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-123": linearIssue("ABC-123") } });
    const { todos, project, issues } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    await todos.attachIssue(todo.id, ISSUE_URL);
    todos.remove(todo.id);
    expect(issues.findOwner("ABC-123")).toBeNull();
    expect(issues.isSeen("ABC-123")).toBe(true);
  });

  test("an unknown todo is not_found and nothing is fetched or seen", async () => {
    const fake = fakeLinearReader();
    const { todos, issues } = setup(fake.reader);
    expect(await rejection(todos.attachIssue("nope", ISSUE_URL))).toMatchObject({
      code: "not_found",
    });
    expect(fake.calls).toEqual([]);
    expect(issues.isSeen("ABC-123")).toBe(false);
  });

  test("without a reader the issue is attached and seen without fetching: not configured", async () => {
    const { todos, project, issues } = setup(null);
    const todo = todos.create(project.id, { title: "A" });
    const attached = await todos.attachIssue(todo.id, ISSUE_URL);
    expect(attached.linearIssue).toEqual({
      identifier: "ABC-123",
      url: ISSUE_URL,
      snapshot: null,
      state: "not_configured",
      reason: "Linear not configured",
    });
    expect(issues.isSeen("ABC-123")).toBe(true);
  });

  test("a failed fetch still attaches the issue as couldn't load, keeping Retry-After", async () => {
    const fake = fakeLinearReader({
      issues: { "ABC-123": new LinearFetchError("rate_limited", "rate-limited by Linear", 90_000) },
    });
    const { todos, project, issues } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    const attached = await todos.attachIssue(todo.id, ISSUE_URL);
    expect(attached.linearIssue).toMatchObject({
      identifier: "ABC-123",
      snapshot: null,
      state: "couldnt_load",
      reason: "rate-limited by Linear",
    });
    expect(issues.findByTodo(todo.id)).toMatchObject({
      lastAttemptAt: NOW,
      retryNotBefore: "2026-03-01T10:01:30.000Z",
    });
  });

  test("dates a fetch from when it was sent, as a sync does, however long Linear takes", async () => {
    const fake = fakeLinearReader({
      issues: {
        "ABC-1": linearIssue("ABC-1"),
        "ABC-2": new LinearFetchError("rate_limited", "rate-limited by Linear", 90_000),
      },
    });
    let whileFetching = (): void => undefined;
    const slow: LinearReader = {
      ...fake.reader,
      getIssue: (identifier) => {
        whileFetching();
        return fake.reader.getIssue(identifier);
      },
    };
    const { todos, project, issues, clock } = setup(slow);
    whileFetching = () => {
      clock.advance(3_000);
    };
    const loaded = todos.create(project.id, { title: "Loaded" });
    const failed = todos.create(project.id, { title: "Failed" });

    const attached = await todos.attachIssue(loaded.id, "https://linear.app/acme/issue/ABC-1");
    expect(attached.linearIssue?.snapshot?.fetchedAt).toBe(NOW);

    await todos.attachIssue(failed.id, "https://linear.app/acme/issue/ABC-2");
    expect(issues.findByTodo(failed.id)).toMatchObject({
      lastAttemptAt: "2026-03-01T10:00:03.000Z",
      retryNotBefore: "2026-03-01T10:01:33.000Z",
    });
  });

  test("unexpected reader errors become a generic reason", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-123": new TypeError("secret header") } });
    const { todos, project } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    expect((await todos.attachIssue(todo.id, ISSUE_URL)).linearIssue).toMatchObject({
      state: "couldnt_load",
      reason: "Linear request failed",
    });
  });

  test("a reader that never answers times out with a reason", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-123": "hang" } });
    const { todos, project } = setup(fake.reader, { timeoutMs: 20 });
    const todo = todos.create(project.id, { title: "A" });
    const started = performance.now();
    const attached = await todos.attachIssue(todo.id, ISSUE_URL);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(attached.linearIssue).toMatchObject({
      state: "couldnt_load",
      reason: "Linear did not respond within 0.02 seconds",
    });
  });

  test("attaching an issue that is already done in Linear ticks the todo", async () => {
    const fake = fakeLinearReader({
      issues: { "ABC-123": linearIssue("ABC-123", { status: "Done", stateType: "completed" }) },
    });
    const { todos, project } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    expect(await todos.attachIssue(todo.id, ISSUE_URL)).toMatchObject({
      done: true,
      linearIssue: { state: "fresh", snapshot: { stateType: "completed" } },
    });
  });

  test("todos carry the cached issue without calling Linear", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-123": linearIssue("ABC-123") } });
    const { todos, project } = setup(fake.reader);
    const todo = todos.create(project.id, { title: "A" });
    await todos.attachIssue(todo.id, ISSUE_URL);
    todos.update(todo.id, { title: "B" });
    todos.toggle(todo.id);
    expect(todos.listAcross()[0]?.linearIssue).toMatchObject({ identifier: "ABC-123" });
    expect(todos.toggle(todo.id).linearIssue).toMatchObject({ identifier: "ABC-123" });
    expect(fake.calls).toEqual(["getIssue:ABC-123"]);
  });
});
