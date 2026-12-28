import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { Link } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";

const LinkRowSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  url: z.string(),
  title: z.string(),
  description: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

const COLUMNS = "id, project_id, url, title, description, created_at, updated_at";

const toLink = (raw: unknown): Link => {
  const row = LinkRowSchema.parse(raw);
  return {
    id: row.id,
    projectId: row.project_id,
    url: row.url,
    title: row.title,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export interface LinksRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  projectExists(projectId: string): boolean;
  /** Newest first by creation order. */
  list(projectId: string): Link[];
  find(id: string): Link | null;
  insert(link: Link): void;
  update(link: Link): void;
  delete(id: string): void;
}

export function createLinksRepo(db: Database): LinksRepo {
  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    projectExists: (projectId) =>
      db.query("SELECT 1 AS found FROM projects WHERE id = ?").get(projectId) !== null,

    list: (projectId) =>
      db
        .query(`SELECT ${COLUMNS} FROM links WHERE project_id = ? ORDER BY seq DESC`)
        .all(projectId)
        .map(toLink),

    find(id) {
      const row = db.query(`SELECT ${COLUMNS} FROM links WHERE id = ?`).get(id);
      return row === null ? null : toLink(row);
    },

    insert(link) {
      db.query(
        `INSERT INTO links (id, project_id, url, title, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        link.id,
        link.projectId,
        link.url,
        link.title,
        link.description,
        link.createdAt,
        link.updatedAt,
      );
    },

    update(link) {
      db.query(
        "UPDATE links SET url = ?, title = ?, description = ?, updated_at = ? WHERE id = ?",
      ).run(link.url, link.title, link.description, link.updatedAt, link.id);
    },

    delete(id) {
      db.query("DELETE FROM links WHERE id = ?").run(id);
    },
  };
}
