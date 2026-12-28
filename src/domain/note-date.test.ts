import { describe, expect, test } from "bun:test";
import { localDateOf, noteDate, sortNotesByDate } from "./note-date.ts";

/** Runs `fn` with `process.env.TZ` set to `tz`, restoring the previous value afterwards. */
function withTimeZone<T>(tz: string, fn: () => T): T {
  const previous = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

const summary = (
  title: string,
  createdAt: string,
  meetingDate: string | null = null,
): { title: string; createdAt: string; meetingDate: string | null } => ({
  title,
  createdAt,
  meetingDate,
});

describe("localDateOf", () => {
  test("formats the local calendar date of an instant as YYYY-MM-DD", () => {
    const instant = new Date("2026-11-20T23:30:00.000Z");
    expect(withTimeZone("Europe/Stockholm", () => localDateOf(instant))).toBe("2026-11-21");
    expect(withTimeZone("America/Los_Angeles", () => localDateOf(instant))).toBe("2026-11-20");
  });
});

describe("noteDate", () => {
  test("a transcript with a meeting date is dated by its meeting", () => {
    expect(noteDate(summary("Standup", "2026-11-23T09:00:00.000Z", "2026-11-18"))).toBe(
      "2026-11-18",
    );
  });

  test("a note (or a transcript without meeting date) is dated by its local creation date", () => {
    withTimeZone("Europe/Stockholm", () => {
      expect(noteDate(summary("Idea", "2026-11-20T23:30:00.000Z"))).toBe("2026-11-21");
      expect(noteDate(summary("Call", "2026-11-19T08:00:00.000Z", null))).toBe("2026-11-19");
    });
  });
});

describe("sortNotesByDate", () => {
  test("orders by date, newest first, keeping the given order for notes on the same date", () => {
    withTimeZone("Europe/Stockholm", () => {
      const notes = [
        summary("Pasted late, old meeting", "2026-11-23T10:00:00.000Z", "2026-11-02"),
        summary("Same day, created later", "2026-11-20T15:00:00.000Z"),
        summary("Same day, created earlier", "2026-11-20T09:00:00.000Z"),
        summary("Newest meeting", "2026-11-21T08:00:00.000Z", "2026-11-22"),
      ];
      expect(sortNotesByDate(notes).map((n) => n.title)).toEqual([
        "Newest meeting",
        "Same day, created later",
        "Same day, created earlier",
        "Pasted late, old meeting",
      ]);
    });
  });

  test("does not mutate its input", () => {
    const notes = [
      summary("A", "2026-11-01T10:00:00.000Z"),
      summary("B", "2026-11-05T10:00:00.000Z"),
    ];
    sortNotesByDate(notes);
    expect(notes.map((n) => n.title)).toEqual(["A", "B"]);
  });
});
