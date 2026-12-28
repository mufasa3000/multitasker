import type { NoteSummary } from "./types.ts";

type Dated = Pick<NoteSummary, "createdAt" | "meetingDate">;

/** The calendar date (`YYYY-MM-DD`) of an instant in the machine's local timezone. */
export function localDateOf(instant: Date): string {
  const month = String(instant.getMonth() + 1).padStart(2, "0");
  const day = String(instant.getDate()).padStart(2, "0");
  return `${String(instant.getFullYear())}-${month}-${day}`;
}

/** A note's date: its meeting date when it has one (transcripts), otherwise its local creation date. */
export function noteDate(note: Dated): string {
  return note.meetingDate ?? localDateOf(new Date(note.createdAt));
}

/**
 * Notes by date, newest first. Notes on the same date keep their given order (the repository
 * lists newest-created first). Returns a new array.
 */
export function sortNotesByDate<T extends Dated>(notes: readonly T[]): T[] {
  return notes
    .map((note) => ({ note, date: noteDate(note) }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map(({ note }) => note);
}
