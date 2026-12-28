import { describe, expect, test } from "bun:test";
import { makeTempDir, openTestDb } from "../../test/helpers.ts";
import type { Link } from "../domain/types.ts";
import { createLinksRepo } from "./links-repo.ts";
import { createProjectsRepo } from "./projects-repo.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const link = (id: string, overrides: Partial<Link> = {}): Link => ({
  id,
  projectId: "p1",
  url: `https://example.com/${id}`,
  title: `Title ${id}`,
  description: `Description ${id}`,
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
  return { repo: createLinksRepo(db) };
}

describe("links repo", () => {
  test("inserts and finds a link with every field mapped", () => {
    const { repo } = setup();
    repo.insert(link("l1"));
    expect(repo.find("l1")).toEqual(link("l1"));
    expect(repo.find("missing")).toBeNull();
  });

  test("lists a project's links newest first by creation order", () => {
    const { repo } = setup();
    repo.insert(link("a"));
    repo.insert(link("other", { projectId: "p2" }));
    repo.insert(link("b"));
    expect(repo.list("p1").map((l) => l.id)).toEqual(["b", "a"]);
  });

  test("update changes url, title and description; delete removes", () => {
    const { repo } = setup();
    repo.insert(link("a"));
    const changed = link("a", {
      url: "https://example.org/x",
      title: "T2",
      description: "D2",
      updatedAt: "2026-02-01T00:00:00.000Z",
    });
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
