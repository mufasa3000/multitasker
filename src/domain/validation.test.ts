import { describe, expect, test } from "bun:test";
import type { ZodType } from "zod";
import { DomainError } from "./errors.ts";
import {
  DescriptionSchema,
  LIMITS,
  LinearUrlSchema,
  LinkInputSchema,
  NoteInputSchema,
  NotePatchSchema,
  parseInput,
  ProjectInputSchema,
  TodoInputSchema,
  TodoPatchSchema,
} from "./validation.ts";

function validationError(schema: ZodType, input: unknown): DomainError {
  try {
    parseInput(schema, input);
  } catch (err) {
    if (err instanceof DomainError) return err;
    throw err;
  }
  throw new Error("expected parseInput to throw");
}

describe("LIMITS", () => {
  test("match the global constraints", () => {
    expect(LIMITS).toEqual({
      projectNameMax: 200,
      projectDescriptionMax: 5_000,
      todoTitleMax: 500,
      todoDetailsMax: 20_000,
      noteTitleMax: 200,
      noteBodyMax: 2_000_000,
      snapshotTitleMax: 200,
      snapshotBodyMax: 2_000_000,
      descriptionMax: 2_000,
      linkTitleMax: 200,
      linkUrlMax: 2_000,
      linearApiKeyMax: 200,
      slackChannelIdMax: 40,
      slackChannelNameMax: 200,
      slackTitleMax: 200,
      slackSummaryMax: 2_000,
      slackThreadsPerCheckMax: 200,
    });
  });
});

describe("parseInput with ProjectInputSchema", () => {
  test("trims strings and maps an empty description to null", () => {
    expect(parseInput(ProjectInputSchema, { name: "  Website  ", description: "   " })).toEqual({
      name: "Website",
      description: null,
    });
  });

  test("defaults a missing description to null", () => {
    expect(parseInput(ProjectInputSchema, { name: "Website" })).toEqual({
      name: "Website",
      description: null,
    });
  });

  test("keeps a non-empty description trimmed", () => {
    expect(parseInput(ProjectInputSchema, { name: "A", description: " about \n" })).toEqual({
      name: "A",
      description: "about",
    });
  });

  test("rejects a missing name", () => {
    const err = validationError(ProjectInputSchema, {});
    expect(err.code).toBe("validation");
    expect(err.message).toBe("name is required");
    expect(err.field).toBe("name");
  });

  test("rejects a whitespace-only name", () => {
    expect(validationError(ProjectInputSchema, { name: "   " }).message).toBe("name is required");
  });

  test("rejects a non-object input", () => {
    expect(validationError(ProjectInputSchema, "nope").code).toBe("validation");
    expect(validationError(ProjectInputSchema, null).code).toBe("validation");
  });

  test("accepts a name at the limit and rejects one over it", () => {
    const atLimit = "a".repeat(LIMITS.projectNameMax);
    expect(parseInput(ProjectInputSchema, { name: atLimit }).name).toBe(atLimit);
    const err = validationError(ProjectInputSchema, { name: atLimit + "a" });
    expect(err.message).toBe("name must be at most 200 characters");
    expect(err.field).toBe("name");
  });

  test("limits the description to 5,000 characters", () => {
    const err = validationError(ProjectInputSchema, {
      name: "A",
      description: "d".repeat(5_001),
    });
    expect(err.message).toBe("description must be at most 5000 characters");
    expect(err.field).toBe("description");
  });

  test("measures the limit after trimming", () => {
    const padded = ` ${"a".repeat(LIMITS.projectNameMax)} `;
    expect(parseInput(ProjectInputSchema, { name: padded }).name).toHaveLength(200);
  });
});

describe("todo schemas", () => {
  test("TodoInputSchema requires a title and nulls empty details", () => {
    expect(parseInput(TodoInputSchema, { title: " Do it ", details: "" })).toEqual({
      title: "Do it",
      details: null,
      priority: "medium",
    });
    expect(validationError(TodoInputSchema, { title: " " }).message).toBe("title is required");
  });

  test("TodoInputSchema enforces title and details limits", () => {
    expect(validationError(TodoInputSchema, { title: "t".repeat(501) }).message).toBe(
      "title must be at most 500 characters",
    );
    expect(
      validationError(TodoInputSchema, { title: "t", details: "d".repeat(20_001) }).message,
    ).toBe("details must be at most 20000 characters");
  });

  test("TodoPatchSchema only includes the supplied fields", () => {
    expect(parseInput(TodoPatchSchema, { title: " New " })).toEqual({ title: "New" });
    expect(parseInput(TodoPatchSchema, {})).toEqual({});
    expect(parseInput(TodoPatchSchema, { done: true })).toEqual({ done: true });
  });

  test("TodoPatchSchema maps empty or null details to null (clearing them)", () => {
    expect(parseInput(TodoPatchSchema, { details: "  " })).toEqual({ details: null });
    expect(parseInput(TodoPatchSchema, { details: null })).toEqual({ details: null });
  });

  test("TodoPatchSchema rejects an empty title and a non-boolean done", () => {
    expect(validationError(TodoPatchSchema, { title: "  " }).message).toBe("title is required");
    expect(validationError(TodoPatchSchema, { done: "yes" }).field).toBe("done");
  });

  test("TodoInputSchema defaults priority to medium and accepts low, medium and high (AC-12.1, AC-12.2)", () => {
    expect(parseInput(TodoInputSchema, { title: "t" }).priority).toBe("medium");
    expect(parseInput(TodoInputSchema, { title: "t", priority: null }).priority).toBe("medium");
    for (const priority of ["low", "medium", "high"] as const) {
      expect(parseInput(TodoInputSchema, { title: "t", priority }).priority).toBe(priority);
    }
  });

  test("TodoPatchSchema includes priority only when supplied", () => {
    expect(parseInput(TodoPatchSchema, { priority: "high" })).toEqual({ priority: "high" });
    expect(parseInput(TodoPatchSchema, { title: "t" })).toEqual({ title: "t" });
  });

  test("an unknown priority is rejected with a message naming the choices (AC-12.5)", () => {
    const onCreate = validationError(TodoInputSchema, { title: "t", priority: "urgent" });
    expect(onCreate.message).toBe("priority must be low, medium or high");
    expect(onCreate.field).toBe("priority");
    const onPatch = validationError(TodoPatchSchema, { priority: "" });
    expect(onPatch.message).toBe("priority must be low, medium or high");
    expect(onPatch.field).toBe("priority");
  });
});

describe("note schemas", () => {
  test("NoteInputSchema accepts a transcript with a meeting date", () => {
    expect(
      parseInput(NoteInputSchema, {
        kind: "transcript",
        title: " Kickoff ",
        body: " text ",
        meetingDate: "2026-11-23",
      }),
    ).toEqual({ kind: "transcript", title: "Kickoff", body: "text", meetingDate: "2026-11-23" });
  });

  test("NoteInputSchema defaults a missing meeting date to null", () => {
    expect(parseInput(NoteInputSchema, { kind: "note", title: "T", body: "B" })).toEqual({
      kind: "note",
      title: "T",
      body: "B",
      meetingDate: null,
    });
  });

  test("NoteInputSchema maps an empty meeting date to null", () => {
    expect(
      parseInput(NoteInputSchema, { kind: "transcript", title: "T", body: "B", meetingDate: " " })
        .meetingDate,
    ).toBeNull();
  });

  test("NoteInputSchema rejects a meeting date on a note", () => {
    const err = validationError(NoteInputSchema, {
      kind: "note",
      title: "T",
      body: "B",
      meetingDate: "2026-11-23",
    });
    expect(err.code).toBe("validation");
    expect(err.message).toBe("meeting date is only allowed on transcripts");
    expect(err.field).toBe("meetingDate");
  });

  test.each(["2026-13-01", "2026-02-30", "23/11/2026", "2026-1-1", "yesterday"])(
    "NoteInputSchema rejects the malformed meeting date %p",
    (meetingDate) => {
      const err = validationError(NoteInputSchema, {
        kind: "transcript",
        title: "T",
        body: "B",
        meetingDate,
      });
      expect(err.message).toBe("meeting date must be YYYY-MM-DD");
      expect(err.field).toBe("meetingDate");
    },
  );

  test("NoteInputSchema requires title and body and rejects an unknown kind", () => {
    expect(validationError(NoteInputSchema, { kind: "note", body: "B" }).message).toBe(
      "title is required",
    );
    expect(validationError(NoteInputSchema, { kind: "note", title: "T", body: " " }).message).toBe(
      "body is required",
    );
    expect(validationError(NoteInputSchema, { kind: "memo", title: "T", body: "B" }).field).toBe(
      "kind",
    );
  });

  test("NoteInputSchema enforces title and body limits", () => {
    expect(
      validationError(NoteInputSchema, { kind: "note", title: "t".repeat(201), body: "B" }).message,
    ).toBe("title must be at most 200 characters");
    expect(
      validationError(NoteInputSchema, { kind: "note", title: "T", body: "b".repeat(2_000_001) })
        .message,
    ).toBe("body must be at most 2000000 characters");
  });

  test("NotePatchSchema only includes the supplied fields and allows clearing the date", () => {
    expect(parseInput(NotePatchSchema, { title: " New " })).toEqual({ title: "New" });
    expect(parseInput(NotePatchSchema, { meetingDate: null })).toEqual({ meetingDate: null });
    expect(parseInput(NotePatchSchema, { meetingDate: "2026-01-31" })).toEqual({
      meetingDate: "2026-01-31",
    });
  });

  test("NotePatchSchema rejects kind note together with a meeting date", () => {
    expect(
      validationError(NotePatchSchema, { kind: "note", meetingDate: "2026-11-23" }).message,
    ).toBe("meeting date is only allowed on transcripts");
    expect(parseInput(NotePatchSchema, { kind: "note", meetingDate: null })).toEqual({
      kind: "note",
      meetingDate: null,
    });
  });
});

describe("DescriptionSchema", () => {
  test("trims and requires 1-2000 characters", () => {
    expect(parseInput(DescriptionSchema, "  hello ")).toBe("hello");
    expect(parseInput(DescriptionSchema, "d".repeat(2_000))).toHaveLength(2_000);
  });

  test("names the description field in errors", () => {
    const missing = validationError(DescriptionSchema, "   ");
    expect(missing.message).toBe("description is required");
    expect(missing.field).toBe("description");
    expect(validationError(DescriptionSchema, undefined).message).toBe("description is required");
    expect(validationError(DescriptionSchema, "d".repeat(2_001)).message).toBe(
      "description must be at most 2000 characters",
    );
  });
});

describe("LinkInputSchema", () => {
  const valid = { url: " https://example.com/a?b=1 ", title: " Docs ", description: " Handy " };

  test("accepts an absolute https URL and trims fields", () => {
    expect(parseInput(LinkInputSchema, valid)).toEqual({
      url: "https://example.com/a?b=1",
      title: "Docs",
      description: "Handy",
    });
  });

  test("accepts http URLs", () => {
    expect(parseInput(LinkInputSchema, { ...valid, url: "http://localhost:3000" }).url).toBe(
      "http://localhost:3000",
    );
  });

  test.each([
    "javascript:alert(1)",
    "ftp://example.com",
    "example.com",
    "//example.com",
    "https://",
  ])("rejects the URL %p", (url) => {
    const err = validationError(LinkInputSchema, { ...valid, url });
    expect(err.message).toBe("URL must start with http:// or https://");
    expect(err.field).toBe("url");
  });

  test("requires url, title and description", () => {
    expect(validationError(LinkInputSchema, { ...valid, url: " " }).message).toBe(
      "URL is required",
    );
    expect(validationError(LinkInputSchema, { ...valid, title: "" }).message).toBe(
      "title is required",
    );
    expect(validationError(LinkInputSchema, { ...valid, description: " " }).message).toBe(
      "description is required",
    );
  });

  test("enforces the URL, title and description limits", () => {
    const longUrl = `https://example.com/${"a".repeat(2_000)}`;
    expect(validationError(LinkInputSchema, { ...valid, url: longUrl }).message).toBe(
      "URL must be at most 2000 characters",
    );
    expect(validationError(LinkInputSchema, { ...valid, title: "t".repeat(201) }).message).toBe(
      "title must be at most 200 characters",
    );
    expect(
      validationError(LinkInputSchema, { ...valid, description: "d".repeat(2_001) }).message,
    ).toBe("description must be at most 2000 characters");
  });
});

describe("LinearUrlSchema", () => {
  test("trims and requires the URL, naming the url field", () => {
    expect(parseInput(LinearUrlSchema, " https://linear.app/acme/issue/ABC-1 ")).toBe(
      "https://linear.app/acme/issue/ABC-1",
    );
    for (const input of ["", "  ", undefined, null, 42]) {
      const err = validationError(LinearUrlSchema, input);
      expect(err.field).toBe("url");
    }
    expect(validationError(LinearUrlSchema, " ").message).toBe("URL is required");
  });

  test("limits the URL to 2,000 characters", () => {
    expect(
      validationError(LinearUrlSchema, `https://linear.app/${"a".repeat(2_000)}`).message,
    ).toBe("URL must be at most 2000 characters");
  });
});
