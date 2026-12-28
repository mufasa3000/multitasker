import { describe, expect, test } from "bun:test";
import { fakeLinearReader, linearIssue } from "../../test/fake-linear.ts";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { LinearFetchError, type LinearReader } from "../sources/linear/types.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createLinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createTodosRepo } from "../storage/todos-repo.ts";
import { createLinearSyncService } from "./linear-sync.ts";
import { createProjectsService } from "./projects.ts";
import { createTodosService } from "./todos.ts";

const NOW = "2026-03-01T10:00:00.000Z";
const MINUTE = 60_000;

function setup(reader: LinearReader | null, opts: { timeoutMs?: number } = {}) {
  const dir = makeTempDir();
  const db = openTestDb(dir);
  const clock = fixedClock(NOW);
  const ids = sequentialIds("x");
  const projects = createProjectsService({
    repo: createProjectsRepo(db),
    files: createFileStore(dir, sequentialIds("k")),
    ids,
    clock,
  });
  const issues = createLinearIssuesRepo(db);
  const todosRepo = createTodosRepo(db, { linearConfigured: () => reader !== null });
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const todos = createTodosService({
    repo: todosRepo,
    issues,
    ids,
    clock,
    reader: () => reader,
    timeoutMs,
  });
  const sync = createLinearSyncService({
    issues,
    todos: todosRepo,
    projects,
    ids,
    clock,
    reader: () => reader,
    cacheMs: 5 * MINUTE,
    timeoutMs,
  });
  const alpha = projects.create({ name: "Alpha" });
  const inbox = projects.inbox();
  return { db, clock, projects, todos, issues, sync, alpha, inbox };
}

const at = (ms: number) => new Date(new Date(NOW).getTime() + ms).toISOString();
const imports = (calls: string[]) => calls.filter((call) => call === "listMyOpenIssues").length;
const issueFetches = (calls: string[]) => calls.filter((call) => call.startsWith("getIssue:"));

describe("linear sync: import my issues", () => {
  test("imports each open issue as an inbox todo with mapped priority and a fresh snapshot", async () => {
    const urgent = linearIssue("ABC-1", { title: "Urgent thing", priority: "high" });
    const mine = [
      urgent,
      linearIssue("ABC-2", { title: "No priority", priority: null }),
      linearIssue("ABC-3", { title: "Low thing", priority: "low" }),
      linearIssue("ABC-4", { title: "Medium thing", priority: "medium" }),
    ];
    const fake = fakeLinearReader({ mine });
    const { sync, todos, issues, inbox } = setup(fake.reader);

    const result = await sync.sync();

    expect(result).toEqual({
      imported: 4,
      refreshed: 0,
      completed: 0,
      importError: null,
      lastImportAt: NOW,
    });
    const imported = todos.list(inbox.id);
    expect(imported.map((t) => [t.title, t.priority, t.details, t.done])).toEqual([
      ["Urgent thing", "high", null, false],
      ["No priority", "medium", null, false],
      ["Medium thing", "medium", null, false],
      ["Low thing", "low", null, false],
    ]);
    expect(imported[0]?.linearIssue).toEqual({
      identifier: "ABC-1",
      url: urgent.url,
      snapshot: { ...urgent, fetchedAt: NOW },
      state: "fresh",
      reason: null,
    });
    for (const identifier of ["ABC-1", "ABC-2", "ABC-3", "ABC-4"]) {
      expect(issues.isSeen(identifier)).toBe(true);
    }
    // Freshly imported snapshots are not fetched again in the same sync.
    expect(fake.calls).toEqual(["listMyOpenIssues"]);
    expect(sync.status()).toEqual({ lastImportAt: NOW, importError: null });
  });

  test("never imports an issue seen before: attached, detached, or imported and deleted", async () => {
    const fake = fakeLinearReader({
      issues: { "ABC-1": linearIssue("ABC-1"), "ABC-3": linearIssue("ABC-3") },
      mine: [linearIssue("ABC-2")],
    });
    const { sync, todos, alpha, inbox, clock } = setup(fake.reader);
    const attached = todos.create(alpha.id, { title: "Attached" });
    await todos.attachIssue(attached.id, "https://linear.app/acme/issue/ABC-1");
    const detached = todos.create(alpha.id, { title: "Detached" });
    await todos.attachIssue(detached.id, "https://linear.app/acme/issue/ABC-3");
    todos.detachIssue(detached.id);
    await sync.sync();
    const [imported] = todos.list(inbox.id);
    todos.remove(imported?.id ?? "");

    fake.outcomes.mine = ["ABC-1", "ABC-2", "ABC-3", "ABC-4"].map((id) => linearIssue(id));
    clock.advance(6 * MINUTE);
    const result = await sync.sync();

    expect(result.imported).toBe(1);
    expect(todos.list(inbox.id).map((t) => t.linearIssue?.identifier)).toEqual(["ABC-4"]);
    expect(todos.list(alpha.id).map((t) => [t.title, t.linearIssue?.identifier ?? null])).toEqual([
      ["Attached", "ABC-1"],
      ["Detached", null],
    ]);
  });

  test("skips issues Linear reports as completed or canceled, and repeated identifiers", async () => {
    const fake = fakeLinearReader({
      mine: [
        linearIssue("ABC-1", { stateType: "completed" }),
        linearIssue("ABC-2", { stateType: "canceled" }),
        linearIssue("abc-3"),
        linearIssue("ABC-3"),
      ],
    });
    const { sync, todos, inbox } = setup(fake.reader);
    expect((await sync.sync()).imported).toBe(1);
    expect(todos.list(inbox.id).map((t) => t.linearIssue?.identifier)).toEqual(["ABC-3"]);
  });

  test("uses the identifier when the title is empty and cuts titles to 500 characters", async () => {
    const fake = fakeLinearReader({
      mine: [
        linearIssue("ABC-1", { title: "   " }),
        linearIssue("ABC-2", { title: "t".repeat(600) }),
      ],
    });
    const { sync, todos, inbox } = setup(fake.reader);
    await sync.sync();
    expect(todos.list(inbox.id).map((t) => t.title)).toEqual(["ABC-1", "t".repeat(500)]);
  });

  test("imports at most once per cache window", async () => {
    const fake = fakeLinearReader({ mine: [] });
    const { sync, clock } = setup(fake.reader);
    await sync.sync();
    clock.advance(4 * MINUTE);
    await sync.sync();
    expect(imports(fake.calls)).toBe(1);
    clock.advance(MINUTE);
    await sync.sync();
    expect(imports(fake.calls)).toBe(2);
  });

  test("force imports within the cache window", async () => {
    const fake = fakeLinearReader({ mine: [] });
    const { sync, clock } = setup(fake.reader);
    await sync.sync();
    fake.outcomes.mine = [linearIssue("ABC-1")];
    clock.advance(MINUTE);
    expect(await sync.sync({ force: true })).toMatchObject({
      imported: 1,
      lastImportAt: at(MINUTE),
    });
    expect(imports(fake.calls)).toBe(2);
  });

  test("a failed import shows the reason, keeps the last success, and waits out the window", async () => {
    const fake = fakeLinearReader({ mine: [] });
    const { sync, clock } = setup(fake.reader);
    await sync.sync();
    fake.outcomes.mine = new LinearFetchError("network", "Linear is unreachable");
    clock.advance(6 * MINUTE);
    expect(await sync.sync()).toMatchObject({
      imported: 0,
      importError: "Linear is unreachable",
      lastImportAt: NOW,
    });
    expect(sync.status()).toEqual({ lastImportAt: NOW, importError: "Linear is unreachable" });

    fake.outcomes.mine = [];
    clock.advance(2 * MINUTE);
    await sync.sync();
    expect(imports(fake.calls)).toBe(2);
    clock.advance(3 * MINUTE);
    expect(await sync.sync()).toMatchObject({ importError: null, lastImportAt: at(11 * MINUTE) });
  });

  test("Linear's Retry-After holds off imports, even forced ones, until it passes", async () => {
    const fake = fakeLinearReader({
      mine: new LinearFetchError("rate_limited", "rate-limited by Linear", 20 * MINUTE),
    });
    const { sync, clock } = setup(fake.reader);
    expect(await sync.sync()).toMatchObject({ importError: "rate-limited by Linear" });
    fake.outcomes.mine = [linearIssue("ABC-1")];
    clock.advance(6 * MINUTE);
    await sync.sync();
    await sync.sync({ force: true });
    expect(imports(fake.calls)).toBe(1);
    expect(sync.status().importError).toBe("rate-limited by Linear");
    clock.advance(14 * MINUTE);
    expect(await sync.sync()).toMatchObject({ imported: 1, importError: null });
  });

  test("an import that never answers times out with a reason", async () => {
    const fake = fakeLinearReader({ mine: "hang" });
    const { sync } = setup(fake.reader, { timeoutMs: 20 });
    expect(await sync.sync()).toMatchObject({
      imported: 0,
      importError: "Linear did not respond within 0.02 seconds",
      lastImportAt: null,
    });
  });

  test("unexpected reader errors become a generic reason", async () => {
    const fake = fakeLinearReader({ mine: new TypeError("Authorization: lin_api_secret") });
    const { sync } = setup(fake.reader);
    expect((await sync.sync()).importError).toBe("Linear request failed");
  });

  test("without a Linear key sync does nothing", async () => {
    const { sync, db } = setup(null);
    expect(sync.configured()).toBe(false);
    expect(await sync.sync({ force: true })).toEqual({
      imported: 0,
      refreshed: 0,
      completed: 0,
      importError: null,
      lastImportAt: null,
    });
    expect(sync.status()).toEqual({ lastImportAt: null, importError: null });
    expect(db.query("SELECT count(*) AS n FROM app_state").get()).toEqual({ n: 0 });
  });

  test("configured() is true with a reader", () => {
    expect(setup(fakeLinearReader().reader).sync.configured()).toBe(true);
  });
});

describe("linear sync: refresh attached issues", () => {
  const ISSUE_URL = "https://linear.app/acme/issue/ABC-1";

  async function withAttached(reader: ReturnType<typeof fakeLinearReader>, timeoutMs?: number) {
    const ctx = setup(reader.reader, { timeoutMs });
    // A completed first import keeps the import step quiet in these tests.
    await ctx.sync.sync();
    const todo = ctx.todos.create(ctx.alpha.id, { title: "Login" });
    await ctx.todos.attachIssue(todo.id, ISSUE_URL);
    return { ...ctx, todo };
  }

  test("refreshes issues whose cache is due and leaves fresh ones alone", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-1": linearIssue("ABC-1", { title: "Old" }) } });
    const { sync, todos, todo, clock } = await withAttached(fake);
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { title: "New", status: "In Review" });
    clock.advance(4 * MINUTE);
    expect(await sync.sync()).toMatchObject({ refreshed: 0 });
    expect(issueFetches(fake.calls)).toHaveLength(1);

    clock.advance(MINUTE);
    expect(await sync.sync()).toMatchObject({ refreshed: 1, completed: 0 });
    expect(todos.get(todo.id).linearIssue).toMatchObject({
      state: "fresh",
      snapshot: { title: "New", status: "In Review", fetchedAt: at(5 * MINUTE) },
    });
  });

  test("a failed refresh keeps the last values as stale; a later success makes them fresh", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-1": linearIssue("ABC-1") } });
    const { sync, todos, todo, clock } = await withAttached(fake);
    fake.outcomes.issues["ABC-1"] = new LinearFetchError("network", "Linear is unreachable");
    clock.advance(6 * MINUTE);
    expect(await sync.sync()).toMatchObject({ refreshed: 1 });
    expect(todos.get(todo.id).linearIssue).toMatchObject({
      state: "stale",
      reason: "Linear is unreachable",
      snapshot: { fetchedAt: NOW },
    });
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1");
    clock.advance(6 * MINUTE);
    await sync.sync();
    expect(todos.get(todo.id).linearIssue).toMatchObject({ state: "fresh", reason: null });
  });

  test("an issue never loaded stays couldn't load until a fetch succeeds", async () => {
    const fake = fakeLinearReader();
    const { sync, todos, todo, clock } = await withAttached(fake);
    expect(todos.get(todo.id).linearIssue).toMatchObject({
      state: "couldnt_load",
      reason: "not found in Linear (or no access)",
    });
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1");
    clock.advance(6 * MINUTE);
    await sync.sync();
    expect(todos.get(todo.id).linearIssue).toMatchObject({ state: "fresh" });
  });

  test("Linear's Retry-After holds off refreshing that issue until it passes", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-1": linearIssue("ABC-1") } });
    const { sync, todos, todo, clock } = await withAttached(fake);
    fake.outcomes.issues["ABC-1"] = new LinearFetchError(
      "rate_limited",
      "rate-limited by Linear",
      20 * MINUTE,
    );
    clock.advance(6 * MINUTE);
    await sync.sync();
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { title: "New" });
    clock.advance(10 * MINUTE);
    expect(await sync.sync({ force: true })).toMatchObject({ refreshed: 0 });
    expect(todos.get(todo.id).linearIssue).toMatchObject({ state: "stale" });
    clock.advance(10 * MINUTE);
    expect(await sync.sync()).toMatchObject({ refreshed: 1 });
    expect(todos.get(todo.id).linearIssue).toMatchObject({
      state: "fresh",
      snapshot: { title: "New" },
    });
    expect(issueFetches(fake.calls)).toHaveLength(3);
  });

  test("a refresh that never answers times out and the sync still finishes", async () => {
    const fake = fakeLinearReader({ issues: { "ABC-1": linearIssue("ABC-1") } });
    const { sync, todos, todo, clock } = await withAttached(fake, 20);
    fake.outcomes.issues["ABC-1"] = "hang";
    clock.advance(6 * MINUTE);
    const started = performance.now();
    expect(await sync.sync()).toMatchObject({ refreshed: 1 });
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(todos.get(todo.id).linearIssue).toMatchObject({
      state: "stale",
      reason: "Linear did not respond within 0.02 seconds",
    });
  });

  test("by default refreshes open todos' issues; todoIds picks exactly those todos", async () => {
    const fake = fakeLinearReader({
      issues: Object.fromEntries(["ABC-1", "ABC-2", "ABC-3"].map((id) => [id, linearIssue(id)])),
    });
    const ctx = setup(fake.reader);
    await ctx.sync.sync();
    const [a, b, c] = ["A", "B", "C"].map((title) => ctx.todos.create(ctx.alpha.id, { title }));
    for (const [todo, id] of [
      [a, "ABC-1"],
      [b, "ABC-2"],
      [c, "ABC-3"],
    ] as const) {
      await ctx.todos.attachIssue(todo?.id ?? "", `https://linear.app/acme/issue/${id}`);
    }
    ctx.todos.toggle(c?.id ?? "");
    fake.calls.length = 0;

    ctx.clock.advance(6 * MINUTE);
    expect(await ctx.sync.sync()).toMatchObject({ refreshed: 2 });
    expect(issueFetches(fake.calls).sort()).toEqual(["getIssue:ABC-1", "getIssue:ABC-2"]);

    fake.calls.length = 0;
    ctx.clock.advance(6 * MINUTE);
    expect(await ctx.sync.sync({ todoIds: [c?.id ?? ""] })).toMatchObject({ refreshed: 1 });
    expect(issueFetches(fake.calls)).toEqual(["getIssue:ABC-3"]);
    expect(await ctx.sync.sync({ todoIds: [] })).toMatchObject({ refreshed: 0 });
  });

  test("due issues are fetched concurrently", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const reader: LinearReader = {
      getIssue: async (identifier) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        return linearIssue(identifier);
      },
      listMyOpenIssues: () => Promise.resolve([]),
      listMyTeams: () => Promise.resolve([]),
    };
    const ctx = setup(reader);
    await ctx.sync.sync();
    for (let n = 1; n <= 8; n++) {
      const todo = ctx.todos.create(ctx.alpha.id, { title: `T${String(n)}` });
      await ctx.todos.attachIssue(todo.id, `https://linear.app/acme/issue/ABC-${String(n)}`);
    }
    maxInFlight = 0;
    ctx.clock.advance(6 * MINUTE);
    expect(await ctx.sync.sync()).toMatchObject({ refreshed: 8 });
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(5);
  });
});

describe("linear sync: done in Linear ticks the todo", () => {
  async function attachedStarted() {
    const fake = fakeLinearReader({ issues: { "ABC-1": linearIssue("ABC-1") } });
    const ctx = setup(fake.reader);
    await ctx.sync.sync();
    const todo = ctx.todos.create(ctx.alpha.id, { title: "Login" });
    await ctx.todos.attachIssue(todo.id, "https://linear.app/acme/issue/ABC-1");
    return { ...ctx, fake, todo };
  }

  for (const stateType of ["completed", "canceled"]) {
    test(`a refresh that sees the issue move into ${stateType} ticks the todo`, async () => {
      const { sync, todos, todo, clock, fake } = await attachedStarted();
      fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { status: "Done", stateType });
      clock.advance(6 * MINUTE);
      expect(await sync.sync()).toMatchObject({ refreshed: 1, completed: 1 });
      expect(todos.get(todo.id)).toMatchObject({
        done: true,
        updatedAt: at(6 * MINUTE),
        linearIssue: { state: "fresh", snapshot: { stateType } },
      });
    });
  }

  test("only on the transition: unticking afterwards sticks", async () => {
    const { sync, todos, todo, clock, fake } = await attachedStarted();
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { stateType: "completed" });
    clock.advance(6 * MINUTE);
    await sync.sync();
    todos.toggle(todo.id);
    clock.advance(6 * MINUTE);
    expect(await sync.sync({ todoIds: [todo.id] })).toMatchObject({ refreshed: 1, completed: 0 });
    expect(todos.get(todo.id).done).toBe(false);
  });

  test("an issue reopened and finished again ticks the todo again", async () => {
    const { sync, todos, todo, clock, fake } = await attachedStarted();
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { stateType: "completed" });
    clock.advance(6 * MINUTE);
    await sync.sync();
    todos.toggle(todo.id);
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { stateType: "started" });
    clock.advance(6 * MINUTE);
    await sync.sync();
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { stateType: "completed" });
    clock.advance(6 * MINUTE);
    expect(await sync.sync()).toMatchObject({ completed: 1 });
    expect(todos.get(todo.id).done).toBe(true);
  });

  test("a todo already ticked by hand is not counted", async () => {
    const { sync, todos, todo, clock, fake } = await attachedStarted();
    todos.toggle(todo.id);
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { stateType: "completed" });
    clock.advance(6 * MINUTE);
    expect(await sync.sync({ todoIds: [todo.id] })).toMatchObject({ completed: 0 });
    expect(todos.get(todo.id).done).toBe(true);
  });

  test("a failed refresh never ticks the todo", async () => {
    const { sync, todos, todo, clock, fake } = await attachedStarted();
    fake.outcomes.issues["ABC-1"] = new LinearFetchError("network", "Linear is unreachable");
    clock.advance(6 * MINUTE);
    expect(await sync.sync()).toMatchObject({ completed: 0 });
    expect(todos.get(todo.id).done).toBe(false);
  });
});
