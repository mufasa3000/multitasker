import { describe, expect, test } from "bun:test";
import { makeTempDir, openTestDb } from "../../test/helpers.ts";
import type { Note } from "../domain/types.ts";
import { createNotesRepo } from "./notes-repo.ts";
import { createProjectsRepo } from "./projects-repo.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const note = (id: string, overrides: Partial<Note> = {}): Note => ({
  id,
  projectId: "p1",
  kind: "note",
  title: `Title ${id}`,
  body: `Body ${id}`,
  meetingDate: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

function setup() {
  const db = openTestDb(makeTempDir());
  const projects = createProjectsRepo(db);
  for (const id of ["p1", "p2"]) {
    projects.insert({
      id,
      name: id,
      description: null,
      isInbox: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  return { db, repo: createNotesRepo(db) };
}

describe("notes repo", () => {
  test("inserts and finds a note with every field mapped", () => {
    const { repo } = setup();
    const transcript = note("n1", { kind: "transcript", meetingDate: "2026-11-20" });
    repo.insert(transcript);
    expect(repo.find("n1")).toEqual(transcript);
    expect(repo.find("missing")).toBeNull();
  });

  test("lists a project's notes newest first by creation order, without bodies", () => {
    const { repo } = setup();
    repo.insert(note("a"));
    repo.insert(note("b", { kind: "transcript", meetingDate: "2026-11-20" }));
    repo.insert(note("other", { projectId: "p2" }));
    repo.insert(note("c"));
    const list = repo.list("p1");
    expect(list.map((n) => n.id)).toEqual(["c", "b", "a"]);
    expect(list[1]).toEqual({
      id: "b",
      projectId: "p1",
      kind: "transcript",
      title: "Title b",
      meetingDate: "2026-11-20",
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(list[0]).not.toHaveProperty("body");
  });

  test("update changes kind, title, body and meeting date; delete removes", () => {
    const { repo } = setup();
    repo.insert(note("a", { kind: "transcript", meetingDate: "2026-11-20" }));
    const changed = note("a", { title: "T2", body: "B2", updatedAt: "2026-02-01T00:00:00.000Z" });
    repo.update(changed);
    expect(repo.find("a")).toEqual(changed);
    repo.delete("a");
    expect(repo.find("a")).toBeNull();
  });

  test("projectExists reports whether the project row exists", () => {
    const { repo } = setup();
    expect(repo.projectExists("p1")).toBe(true);
    expect(repo.projectExists("nope")).toBe(false);
  });
});
