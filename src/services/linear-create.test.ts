import { describe, expect, test } from "bun:test";
import {
  TEAM,
  fakeLinearReader,
  fakeLinearWriter,
  linearDeps,
  linearIssue,
} from "../../test/fake-linear.ts";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { loadConfig } from "../config/config.ts";
import { DomainError } from "../domain/errors.ts";
import { LinearFetchError, type LinearReader } from "../sources/linear/types.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createServices } from "./app-services.ts";

/** Real services on a fresh database; Linear answers from fakes. */
function setup(
  reader: LinearReader | null = fakeLinearReader({ issues: { "XYZ-900": linearIssue("XYZ-900") } })
    .reader,
) {
  const dir = makeTempDir();
  const writer = fakeLinearWriter();
  const services = createServices({
    db: openTestDb(dir),
    files: createFileStore(dir, sequentialIds("k")),
    ids: sequentialIds("x"),
    clock: fixedClock("2026-03-01T10:00:00.000Z"),
    config: loadConfig({ MULTITASKER_DATA_DIR: dir }, dir),
    linear: linearDeps(reader, writer.writer).deps,
  });
  const project = services.projects.create({ name: "Alpha" });
  const todo = services.todos.create(project.id, {
    title: "Ship it",
    details: "All of it",
    priority: "high",
  });
  return { services, writer, todo };
}

async function rejection(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error("expected a DomainError");
}

describe("choosing the team for new issues", () => {
  test("stores one of the user's teams", async () => {
    const { services } = setup();
    expect(services.linearCreate.team()).toBeNull();
    expect(await services.linearCreate.chooseTeam(TEAM.id)).toEqual(TEAM);
    expect(services.linearCreate.team()).toEqual(TEAM);
  });

  test("rejects a team that isn't the user's, or none", async () => {
    const { services } = setup();
    expect(await rejection(services.linearCreate.chooseTeam("other"))).toMatchObject({
      code: "validation",
      message: "That team isn't one of your Linear teams",
    });
    expect((await rejection(services.linearCreate.chooseTeam(""))).code).toBe("validation");
    expect(services.linearCreate.team()).toBeNull();
  });

  test("says why the teams couldn't be loaded", async () => {
    const fake = fakeLinearReader({
      teams: new LinearFetchError("network", "Linear is unreachable"),
    });
    const { services } = setup(fake.reader);
    expect(await services.linearCreate.listTeams()).toEqual({
      ok: false,
      reason: "Linear is unreachable",
    });
    expect(await rejection(services.linearCreate.chooseTeam(TEAM.id))).toMatchObject({
      code: "unavailable",
      message: "Couldn't load your Linear teams — Linear is unreachable",
    });
  });
});

describe("creating a Linear issue from a todo", () => {
  test("creates it from the todo in the chosen team and attaches it", async () => {
    const { services, writer, todo } = setup();
    await services.linearCreate.chooseTeam(TEAM.id);
    const updated = await services.linearCreate.createIssue(todo.id);
    expect(writer.created).toEqual([
      { teamId: TEAM.id, title: "Ship it", description: "All of it", priority: "high" },
    ]);
    expect(updated.linearIssue).toMatchObject({ identifier: "XYZ-900", state: "fresh" });
  });

  test("needs a key and a team, and a todo without an issue", async () => {
    const noKey = setup(null);
    expect(await rejection(noKey.services.linearCreate.createIssue(noKey.todo.id))).toMatchObject({
      code: "validation",
      message: "Add a Linear API key in Settings to create Linear issues",
    });

    const { services, writer, todo } = setup();
    expect(await rejection(services.linearCreate.createIssue(todo.id))).toMatchObject({
      code: "validation",
      message: "Choose a team for new Linear issues in Settings",
    });

    await services.linearCreate.chooseTeam(TEAM.id);
    await services.linearCreate.createIssue(todo.id);
    expect((await rejection(services.linearCreate.createIssue(todo.id))).code).toBe("conflict");
    expect(writer.created).toHaveLength(1);
  });

  test("a Linear failure leaves the todo without an issue and says why", async () => {
    const { services, writer, todo } = setup();
    await services.linearCreate.chooseTeam(TEAM.id);
    writer.outcomes.create = new LinearFetchError(
      "no_active_cycle",
      "CON has no current cycle, so no issue was created",
    );
    expect(await rejection(services.linearCreate.createIssue(todo.id))).toMatchObject({
      code: "unavailable",
      message:
        "Couldn't create the Linear issue — CON has no current cycle, so no issue was created",
    });
    expect(services.todos.get(todo.id).linearIssue).toBeNull();
  });
});
