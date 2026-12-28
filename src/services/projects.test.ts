import { describe, expect, spyOn, test } from "bun:test";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { DomainError, type DomainErrorCode } from "../domain/errors.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createProjectsService } from "./projects.ts";

function setup() {
  const dir = makeTempDir();
  const db = openTestDb(dir);
  const clock = fixedClock("2026-03-01T10:00:00.000Z");
  const ids = sequentialIds("p");
  const files = createFileStore(dir, sequentialIds("k"));
  const service = createProjectsService({ repo: createProjectsRepo(db), files, ids, clock });
  return { db, dir, clock, files, service };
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

describe("projects service", () => {
  test("create stores a trimmed project with id and timestamps (AC-1.1)", () => {
    const { service } = setup();
    const project = service.create({ name: "  Website relaunch ", description: "" });
    expect(project).toEqual({
      id: "p1",
      name: "Website relaunch",
      description: null,
      isInbox: false,
      createdAt: "2026-03-01T10:00:00.000Z",
      updatedAt: "2026-03-01T10:00:00.000Z",
    });
    expect(service.get("p1")).toEqual(project);
  });

  test("empty or whitespace name is a validation error (AC-1.2)", () => {
    const { service } = setup();
    expectDomainError(() => service.create({ name: "   " }), "validation", "name is required");
    expect(service.list().filter((p) => !p.isInbox)).toEqual([]);
  });

  test("name longer than 200 characters is rejected", () => {
    const { service } = setup();
    expectDomainError(() => service.create({ name: "x".repeat(201) }), "validation");
  });

  test("duplicate name in any case is a conflict (AC-1.3)", () => {
    const { service } = setup();
    service.create({ name: "Website relaunch" });
    expectDomainError(
      () => service.create({ name: "website relaunch" }),
      "conflict",
      "A project with that name already exists",
    );
    expect(service.list()).toHaveLength(2);
  });

  test("list is the inbox, then alphabetical case-insensitive with open and done counts (AC-1.7)", () => {
    const { service } = setup();
    service.create({ name: "beta" });
    service.create({ name: "Alpha" });
    service.create({ name: "gamma" });
    expect(service.list().map((p) => p.name)).toEqual(["Unassigned", "Alpha", "beta", "gamma"]);
    expect(service.list()[1]).toMatchObject({ openTodoCount: 0, doneTodoCount: 0 });
  });

  test("update changes name and description and bumps updatedAt (AC-1.4)", () => {
    const { service, clock } = setup();
    service.create({ name: "Alpha" });
    clock.advance(1000);
    const updated = service.update("p1", { name: "Alpha 2", description: "New" });
    expect(updated).toMatchObject({
      name: "Alpha 2",
      description: "New",
      createdAt: "2026-03-01T10:00:00.000Z",
      updatedAt: "2026-03-01T10:00:01.000Z",
    });
    expect(service.get("p1").name).toBe("Alpha 2");
  });

  test("update may keep its own name but not take another project's", () => {
    const { service } = setup();
    service.create({ name: "Alpha" });
    service.create({ name: "Beta" });
    expect(service.update("p1", { name: "ALPHA" }).name).toBe("ALPHA");
    expectDomainError(() => service.update("p1", { name: "beta" }), "conflict");
  });

  test("unknown ids are not_found for get, update and remove", async () => {
    const { service } = setup();
    expectDomainError(() => service.get("nope"), "not_found", 'No project with ID "nope"');
    expectDomainError(() => service.update("nope", { name: "x" }), "not_found");
    const error = await service.remove("nope").catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: "not_found" });
  });

  test("remove cascades todos and deletes each stored file of the project (AC-1.5)", async () => {
    const { db, files, service } = setup();
    service.create({ name: "Alpha" });
    service.create({ name: "Beta" });
    const now = "2026-03-01T10:00:00.000Z";
    db.run(
      `INSERT INTO todos (id, project_id, title, created_at, updated_at) VALUES ('t1', 'p1', 'x', '${now}', '${now}')`,
    );
    const insertFile = db.prepare(
      `INSERT INTO files (id, project_id, original_name, size_bytes, sha256, description, storage_key, created_at, updated_at)
       VALUES (?, ?, 'a.txt', 3, 'x', 'd', ?, '${now}', '${now}')`,
    );
    const mine = await files.save(new Uint8Array([1, 2, 3]));
    const theirs = await files.save(new Uint8Array([4, 5, 6]));
    insertFile.run("f1", "p1", mine.storageKey);
    insertFile.run("f2", "p2", theirs.storageKey);

    await service.remove("p1");

    expect(service.list().map((p) => p.name)).toEqual(["Unassigned", "Beta"]);
    expect(db.query("SELECT count(*) AS n FROM todos").get()).toEqual({ n: 0 });
    expect(db.query("SELECT count(*) AS n FROM files").get()).toEqual({ n: 1 });
    expect(await files.exists(mine.storageKey)).toBe(false);
    expect(await files.exists(theirs.storageKey)).toBe(true);
  });

  test("every write runs inside BEGIN IMMEDIATE ... COMMIT", async () => {
    const { db, service } = setup();
    const run = spyOn(db, "run");
    service.create({ name: "Alpha" });
    service.update("p1", { name: "Alpha 2" });
    await service.remove("p1");
    const statements = run.mock.calls.map((call) => call[0]);
    expect(statements.filter((s) => s === "BEGIN IMMEDIATE")).toHaveLength(3);
    expect(statements.filter((s) => s === "COMMIT")).toHaveLength(3);
    expect(statements.filter((s) => s === "ROLLBACK")).toHaveLength(0);
  });

  describe("the Unassigned inbox", () => {
    const INBOX_MESSAGE = "The Unassigned project can't be renamed or deleted";

    test("inbox() returns the built-in Unassigned project", () => {
      const { service } = setup();
      const inbox = service.inbox();
      expect(inbox).toMatchObject({
        id: "inbox",
        name: "Unassigned",
        description: null,
        isInbox: true,
      });
      expect(service.get(inbox.id)).toEqual(inbox);
      expect(service.list()[0]).toMatchObject({ id: "inbox", isInbox: true, openTodoCount: 0 });
    });

    test("cannot be renamed or edited", () => {
      const { service } = setup();
      for (const input of [{ name: "Inbox" }, { name: "Unassigned", description: "Mine" }]) {
        expectDomainError(() => service.update("inbox", input), "validation", INBOX_MESSAGE);
      }
      expect(service.inbox()).toMatchObject({ name: "Unassigned", description: null });
    });

    test("cannot be deleted", async () => {
      const { service } = setup();
      const error = await service.remove("inbox").catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(DomainError);
      expect(error).toMatchObject({ code: "validation", message: INBOX_MESSAGE });
      expect(service.inbox().id).toBe("inbox");
    });

    test("its name is taken", () => {
      const { service } = setup();
      expectDomainError(() => service.create({ name: "unassigned" }), "conflict");
    });
  });
});
