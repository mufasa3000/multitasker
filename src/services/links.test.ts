import { describe, expect, spyOn, test } from "bun:test";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { DomainError, type DomainErrorCode } from "../domain/errors.ts";
import { createLinksRepo } from "../storage/links-repo.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createLinksService } from "./links.ts";

const NOW = "2026-03-01T10:00:00.000Z";
const ROADMAP = {
  url: "https://example.com/roadmap",
  title: "Roadmap",
  description: "Quarterly plan",
};

function setup() {
  const db = openTestDb(makeTempDir());
  createProjectsRepo(db).insert({
    id: "p1",
    name: "Alpha",
    description: null,
    isInbox: false,
    createdAt: NOW,
    updatedAt: NOW,
  });
  const clock = fixedClock(NOW);
  const service = createLinksService({ repo: createLinksRepo(db), ids: sequentialIds("l"), clock });
  return { db, clock, service };
}

const expectDomainError = (
  fn: () => unknown,
  code: DomainErrorCode,
  message?: string,
  field?: string,
) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe(code);
    if (message !== undefined) expect((error as DomainError).message).toBe(message);
    if (field !== undefined) expect((error as DomainError).field).toBe(field);
    return;
  }
  throw new Error("expected a DomainError");
};

describe("links service", () => {
  test("create stores a trimmed link with id and timestamps (AC-8.1)", () => {
    const { service } = setup();
    const link = service.create("p1", { ...ROADMAP, title: " Roadmap  " });
    expect(link).toEqual({
      id: "l1",
      projectId: "p1",
      ...ROADMAP,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(service.get("l1")).toEqual(link);
  });

  test("list is newest first", () => {
    const { service } = setup();
    service.create("p1", { ...ROADMAP, title: "First" });
    service.create("p1", { ...ROADMAP, title: "Second" });
    expect(service.list("p1").map((l) => l.title)).toEqual(["Second", "First"]);
  });

  test("missing description, title or url is rejected naming the field (AC-8.2)", () => {
    const { service } = setup();
    const labels = { description: "description", title: "title", url: "URL" } as const;
    for (const field of ["description", "title", "url"] as const) {
      expectDomainError(
        () => service.create("p1", { ...ROADMAP, [field]: "  " }),
        "validation",
        `${labels[field]} is required`,
        field,
      );
    }
    expect(service.list("p1")).toEqual([]);
  });

  test("non-http(s) URLs are rejected (AC-8.3)", () => {
    const { service } = setup();
    for (const url of ["javascript:alert(1)", "example.com", "ftp://example.com/x"]) {
      expectDomainError(
        () => service.create("p1", { ...ROADMAP, url }),
        "validation",
        "URL must start with http:// or https://",
        "url",
      );
    }
    expect(service.list("p1")).toEqual([]);
  });

  test("update changes url, title and description under the same rules (AC-8.4)", () => {
    const { service, clock } = setup();
    service.create("p1", ROADMAP);
    clock.advance(1000);
    const updated = service.update("l1", {
      url: "http://example.org/plan",
      title: "Plan",
      description: "New",
    });
    expect(updated).toMatchObject({
      url: "http://example.org/plan",
      title: "Plan",
      description: "New",
      createdAt: NOW,
      updatedAt: "2026-03-01T10:00:01.000Z",
    });
    expect(service.get("l1")).toEqual(updated);
    expectDomainError(
      () => service.update("l1", { ...ROADMAP, url: "javascript:alert(1)" }),
      "validation",
    );
    expect(service.get("l1").url).toBe("http://example.org/plan");
  });

  test("remove deletes the link (AC-8.5)", () => {
    const { service } = setup();
    service.create("p1", ROADMAP);
    service.remove("l1");
    expect(service.list("p1")).toEqual([]);
  });

  test("unknown ids are not_found", () => {
    const { service } = setup();
    expectDomainError(() => service.get("nope"), "not_found", 'No link with ID "nope"');
    expectDomainError(() => service.update("nope", ROADMAP), "not_found");
    expectDomainError(() => {
      service.remove("nope");
    }, "not_found");
    expectDomainError(() => service.list("nope"), "not_found", 'No project with ID "nope"');
    expectDomainError(() => service.create("nope", ROADMAP), "not_found");
  });

  test("every write runs inside BEGIN IMMEDIATE ... COMMIT", () => {
    const { db, service } = setup();
    const run = spyOn(db, "run");
    service.create("p1", ROADMAP);
    service.update("l1", ROADMAP);
    service.remove("l1");
    const statements = run.mock.calls.map((call) => call[0]);
    expect(statements.filter((s) => s === "BEGIN IMMEDIATE")).toHaveLength(3);
    expect(statements.filter((s) => s === "COMMIT")).toHaveLength(3);
  });
});
