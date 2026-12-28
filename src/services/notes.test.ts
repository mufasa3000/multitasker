import { describe, expect, spyOn, test } from "bun:test";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../test/helpers.ts";
import { DomainError, type DomainErrorCode } from "../domain/errors.ts";
import { createNotesRepo } from "../storage/notes-repo.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createNotesService } from "./notes.ts";

const NOW = "2026-03-01T10:00:00.000Z";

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
  const service = createNotesService({
    repo: createNotesRepo(db),
    ids: sequentialIds("n"),
    clock,
  });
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

describe("notes service", () => {
  test("create stores a trimmed note with id and timestamps (AC-6.1)", () => {
    const { service } = setup();
    const note = service.create("p1", {
      kind: "note",
      title: "  Kickoff ",
      body: "Line 1\nLine 2",
    });
    expect(note).toEqual({
      id: "n1",
      projectId: "p1",
      kind: "note",
      title: "Kickoff",
      body: "Line 1\nLine 2",
      meetingDate: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(service.get("n1")).toEqual(note);
  });

  test("a 300,000-character transcript is stored in full with line breaks (AC-6.2)", () => {
    const { service } = setup();
    const body = `${"a".repeat(149_999)}\n${"b".repeat(150_000)}`;
    const note = service.create("p1", { kind: "transcript", title: "Standup", body });
    expect(service.get(note.id).body).toBe(body);
  });

  test("list is ordered by date, newest first: meeting date for transcripts, else creation date (AC-6.1)", () => {
    const { service, clock } = setup();
    service.create("p1", { kind: "note", title: "March note", body: "x" });
    clock.advance(24 * 60 * 60 * 1000);
    service.create("p1", {
      kind: "transcript",
      title: "Pasted later, February meeting",
      body: "y",
      meetingDate: "2026-02-10",
    });
    service.create("p1", { kind: "note", title: "Next-day note", body: "z" });
    service.create("p1", { kind: "note", title: "Next-day note, later", body: "w" });
    expect(service.list("p1").map((n) => n.title)).toEqual([
      "Next-day note, later",
      "Next-day note",
      "March note",
      "Pasted later, February meeting",
    ]);
  });

  test("list shows kind, title and meeting date, without bodies (AC-6.1)", () => {
    const { service } = setup();
    service.create("p1", { kind: "note", title: "First", body: "x" });
    service.create("p1", {
      kind: "transcript",
      title: "Second",
      body: "y",
      meetingDate: "2026-11-20",
    });
    const list = service.list("p1");
    expect(list.map((n) => [n.title, n.kind, n.meetingDate])).toEqual([
      ["Second", "transcript", "2026-11-20"],
      ["First", "note", null],
    ]);
    expect(list[0]).not.toHaveProperty("body");
  });

  test("empty title or body is rejected naming the field and nothing is saved (AC-6.3)", () => {
    const { service } = setup();
    expectDomainError(
      () => service.create("p1", { kind: "note", title: "  ", body: "x" }),
      "validation",
      "title is required",
      "title",
    );
    expectDomainError(
      () => service.create("p1", { kind: "note", title: "T", body: " \n " }),
      "validation",
      "body is required",
      "body",
    );
    expect(service.list("p1")).toEqual([]);
  });

  test("title over 200 characters is rejected", () => {
    const { service } = setup();
    expectDomainError(
      () => service.create("p1", { kind: "note", title: "x".repeat(201), body: "b" }),
      "validation",
      "title must be at most 200 characters",
    );
  });

  test("update changes only the supplied fields and bumps updatedAt (AC-6.4, AC-9.10)", () => {
    const { service, clock } = setup();
    service.create("p1", { kind: "note", title: "T", body: "B" });
    clock.advance(1000);
    const updated = service.update("n1", { title: "T2" });
    expect(updated).toMatchObject({
      title: "T2",
      body: "B",
      kind: "note",
      createdAt: NOW,
      updatedAt: "2026-03-01T10:00:01.000Z",
    });
    expect(service.update("n1", { body: "B2", kind: "transcript" })).toMatchObject({
      title: "T2",
      body: "B2",
      kind: "transcript",
    });
    expect(service.get("n1")).toMatchObject({ title: "T2", body: "B2", kind: "transcript" });
  });

  test("update rejects an empty title", () => {
    const { service } = setup();
    service.create("p1", { kind: "note", title: "T", body: "B" });
    expectDomainError(
      () => service.update("n1", { title: " " }),
      "validation",
      "title is required",
    );
    expect(service.get("n1").title).toBe("T");
  });

  describe("meeting date (AC-6.7, AC-6.8)", () => {
    test("transcript stores the given meeting date", () => {
      const { service } = setup();
      const note = service.create("p1", {
        kind: "transcript",
        title: "T",
        body: "B",
        meetingDate: "2026-11-20",
      });
      expect(note.meetingDate).toBe("2026-11-20");
    });

    test("transcript without a meeting date stores null (the UI applies the default)", () => {
      const { service } = setup();
      expect(service.create("p1", { kind: "transcript", title: "T", body: "B" }).meetingDate).toBe(
        null,
      );
      expect(
        service.create("p1", { kind: "transcript", title: "T", body: "B", meetingDate: "" })
          .meetingDate,
      ).toBe(null);
    });

    test("a meeting date on kind note is rejected on create", () => {
      const { service } = setup();
      expectDomainError(
        () =>
          service.create("p1", { kind: "note", title: "T", body: "B", meetingDate: "2026-11-20" }),
        "validation",
        "meeting date is only allowed on transcripts",
        "meetingDate",
      );
    });

    test("a malformed meeting date is rejected", () => {
      const { service } = setup();
      expectDomainError(
        () =>
          service.create("p1", { kind: "transcript", title: "T", body: "B", meetingDate: "20/11" }),
        "validation",
        "meeting date must be YYYY-MM-DD",
      );
    });

    test("a transcript's meeting date can be changed and cleared", () => {
      const { service } = setup();
      service.create("p1", {
        kind: "transcript",
        title: "T",
        body: "B",
        meetingDate: "2026-11-20",
      });
      expect(service.update("n1", { meetingDate: "2026-11-21" }).meetingDate).toBe("2026-11-21");
      expect(service.update("n1", { title: "Other" }).meetingDate).toBe("2026-11-21");
      expect(service.update("n1", { meetingDate: null }).meetingDate).toBe(null);
      expect(service.get("n1").meetingDate).toBe(null);
    });

    test("changing a transcript's kind to note removes its meeting date", () => {
      const { service } = setup();
      service.create("p1", {
        kind: "transcript",
        title: "T",
        body: "B",
        meetingDate: "2026-11-20",
      });
      expect(service.update("n1", { kind: "note" }).meetingDate).toBe(null);
      expect(service.get("n1")).toMatchObject({ kind: "note", meetingDate: null });
    });

    test("a meeting date supplied for an existing note of kind note is rejected", () => {
      const { service } = setup();
      service.create("p1", { kind: "note", title: "T", body: "B" });
      expectDomainError(
        () => service.update("n1", { meetingDate: "2026-11-20" }),
        "validation",
        "meeting date is only allowed on transcripts",
        "meetingDate",
      );
      expectDomainError(
        () => service.update("n1", { kind: "note", meetingDate: "2026-11-20" }),
        "validation",
        "meeting date is only allowed on transcripts",
      );
      expect(service.get("n1").meetingDate).toBe(null);
    });

    test("changing a note to a transcript may set a meeting date in the same update", () => {
      const { service } = setup();
      service.create("p1", { kind: "note", title: "T", body: "B" });
      expect(service.update("n1", { kind: "transcript", meetingDate: "2026-11-20" })).toMatchObject(
        { kind: "transcript", meetingDate: "2026-11-20" },
      );
    });
  });

  test("remove deletes the note (AC-6.5)", () => {
    const { service } = setup();
    service.create("p1", { kind: "note", title: "T", body: "B" });
    service.remove("n1");
    expect(service.list("p1")).toEqual([]);
    expectDomainError(() => service.get("n1"), "not_found");
  });

  test("unknown ids are not_found", () => {
    const { service } = setup();
    expectDomainError(() => service.get("nope"), "not_found", 'No note with ID "nope"');
    expectDomainError(() => service.update("nope", { title: "x" }), "not_found");
    expectDomainError(() => {
      service.remove("nope");
    }, "not_found");
    expectDomainError(() => service.list("nope"), "not_found", 'No project with ID "nope"');
    expectDomainError(
      () => service.create("nope", { kind: "note", title: "T", body: "B" }),
      "not_found",
      'No project with ID "nope"',
    );
  });

  test("every write runs inside BEGIN IMMEDIATE ... COMMIT", () => {
    const { db, service } = setup();
    const run = spyOn(db, "run");
    service.create("p1", { kind: "note", title: "T", body: "B" });
    service.update("n1", { title: "T2" });
    service.remove("n1");
    const statements = run.mock.calls.map((call) => call[0]);
    expect(statements.filter((s) => s === "BEGIN IMMEDIATE")).toHaveLength(3);
    expect(statements.filter((s) => s === "COMMIT")).toHaveLength(3);
  });
});
