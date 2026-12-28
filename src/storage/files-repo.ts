import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { FileAttachment } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";

const FileRowSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  original_name: z.string(),
  media_type: z.string(),
  size_bytes: z.number(),
  sha256: z.string(),
  description: z.string(),
  storage_key: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

const COLUMNS =
  "id, project_id, original_name, media_type, size_bytes, sha256, description, storage_key, created_at, updated_at";

const toFile = (raw: unknown): FileAttachment => {
  const row = FileRowSchema.parse(raw);
  return {
    id: row.id,
    projectId: row.project_id,
    originalName: row.original_name,
    mediaType: row.media_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    description: row.description,
    storageKey: row.storage_key,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export interface FilesRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  projectExists(projectId: string): boolean;
  /** Newest first by creation order. */
  list(projectId: string): FileAttachment[];
  find(id: string): FileAttachment | null;
  insert(file: FileAttachment): void;
  /** Only the description and `updatedAt` are mutable. */
  update(file: FileAttachment): void;
  delete(id: string): void;
}

export function createFilesRepo(db: Database): FilesRepo {
  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    projectExists: (projectId) =>
      db.query("SELECT 1 AS found FROM projects WHERE id = ?").get(projectId) !== null,

    list: (projectId) =>
      db
        .query(`SELECT ${COLUMNS} FROM files WHERE project_id = ? ORDER BY seq DESC`)
        .all(projectId)
        .map(toFile),

    find(id) {
      const row = db.query(`SELECT ${COLUMNS} FROM files WHERE id = ?`).get(id);
      return row === null ? null : toFile(row);
    },

    insert(file) {
      db.query(`INSERT INTO files (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        file.id,
        file.projectId,
        file.originalName,
        file.mediaType,
        file.sizeBytes,
        file.sha256,
        file.description,
        file.storageKey,
        file.createdAt,
        file.updatedAt,
      );
    },

    update(file) {
      db.query("UPDATE files SET description = ?, updated_at = ? WHERE id = ?").run(
        file.description,
        file.updatedAt,
        file.id,
      );
    },

    delete(id) {
      db.query("DELETE FROM files WHERE id = ?").run(id);
    },
  };
}
