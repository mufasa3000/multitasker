import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { Note, NoteSummary } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";

const NoteSummaryRowSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  kind: z.enum(["note", "transcript"]),
  title: z.string(),
  meeting_date: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

const NoteRowSchema = NoteSummaryRowSchema.extend({ body: z.string() });

const SUMMARY_COLUMNS = "id, project_id, kind, title, meeting_date, created_at, updated_at";

const toSummary = (raw: unknown): NoteSummary => {
  const row = NoteSummaryRowSchema.parse(raw);
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    title: row.title,
    meetingDate: row.meeting_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const toNote = (raw: unknown): Note => {
  const row = NoteRowSchema.parse(raw);
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    meetingDate: row.meeting_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export interface NotesRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  projectExists(projectId: string): boolean;
  /** Newest first by creation order; bodies are not loaded. */
  list(projectId: string): NoteSummary[];
  find(id: string): Note | null;
  insert(note: Note): void;
  update(note: Note): void;
  delete(id: string): void;
}

export function createNotesRepo(db: Database): NotesRepo {
  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    projectExists: (projectId) =>
      db.query("SELECT 1 AS found FROM projects WHERE id = ?").get(projectId) !== null,

    list: (projectId) =>
      db
        .query(`SELECT ${SUMMARY_COLUMNS} FROM notes WHERE project_id = ? ORDER BY seq DESC`)
        .all(projectId)
        .map(toSummary),

    find(id) {
      const row = db.query(`SELECT ${SUMMARY_COLUMNS}, body FROM notes WHERE id = ?`).get(id);
      return row === null ? null : toNote(row);
    },

    insert(note) {
      db.query(
        `INSERT INTO notes (id, project_id, kind, title, body, meeting_date, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        note.id,
        note.projectId,
        note.kind,
        note.title,
        note.body,
        note.meetingDate,
        note.createdAt,
        note.updatedAt,
      );
    },

    update(note) {
      db.query(
        `UPDATE notes SET kind = ?, title = ?, body = ?, meeting_date = ?, updated_at = ?
         WHERE id = ?`,
      ).run(note.kind, note.title, note.body, note.meetingDate, note.updatedAt, note.id);
    },

    delete(id) {
      db.query("DELETE FROM notes WHERE id = ?").run(id);
    },
  };
}
