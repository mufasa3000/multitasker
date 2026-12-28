import { describe, expect, test } from "bun:test";
import { makeTempDir, openTestDb } from "../../test/helpers.ts";
import type { FileAttachment } from "../domain/types.ts";
import { createFilesRepo } from "./files-repo.ts";
import { createProjectsRepo } from "./projects-repo.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const file = (id: string, overrides: Partial<FileAttachment> = {}): FileAttachment => ({
  id,
  projectId: "p1",
  originalName: `${id}.pdf`,
  mediaType: "application/pdf",
  sizeBytes: 1234,
  sha256: "ab".repeat(32),
  description: `Description ${id}`,
  storageKey: `key-${id}`,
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
  return { repo: createFilesRepo(db) };
}

describe("files repo", () => {
  test("inserts and finds a file with every field mapped", () => {
    const { repo } = setup();
    repo.insert(file("f1"));
    expect(repo.find("f1")).toEqual(file("f1"));
    expect(repo.find("missing")).toBeNull();
  });

  test("lists a project's files newest first by creation order", () => {
    const { repo } = setup();
    repo.insert(file("a"));
    repo.insert(file("other", { projectId: "p2" }));
    repo.insert(file("b"));
    expect(repo.list("p1").map((f) => f.id)).toEqual(["b", "a"]);
  });

  test("update changes the description; delete removes", () => {
    const { repo } = setup();
    repo.insert(file("a"));
    const changed = file("a", { description: "New", updatedAt: "2026-02-01T00:00:00.000Z" });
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
