import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { Project, ProjectSummary } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";

const ProjectRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  is_inbox: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
});

const ProjectSummaryRowSchema = ProjectRowSchema.extend({
  open_todo_count: z.number(),
  done_todo_count: z.number(),
  high_priority_open_count: z.number(),
});

const toProject = (row: z.infer<typeof ProjectRowSchema>): Project => ({
  id: row.id,
  name: row.name,
  description: row.description,
  isInbox: row.is_inbox === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export interface ProjectsRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  /** The inbox first, then alphabetically (case-insensitive). */
  list(): ProjectSummary[];
  find(id: string): Project | null;
  /** The built-in Unassigned project (created by migration 004). */
  findInbox(): Project | null;
  /** True when another project already uses `name` (case-insensitive). */
  nameTaken(name: string, exceptId?: string): boolean;
  insert(project: Project): void;
  update(project: Project): void;
  delete(id: string): void;
  listStorageKeys(projectId: string): string[];
}

const nameKey = (name: string): string => name.toLowerCase();
const COLUMNS = "id, name, description, is_inbox, created_at, updated_at";

export function createProjectsRepo(db: Database): ProjectsRepo {
  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    list() {
      const rows = db
        .query(
          `SELECT p.id, p.name, p.description, p.is_inbox, p.created_at, p.updated_at,
                  COALESCE(SUM(t.done = 0), 0) AS open_todo_count,
                  COALESCE(SUM(t.done = 1), 0) AS done_todo_count,
                  COALESCE(SUM(t.done = 0 AND t.priority = 'high'), 0) AS high_priority_open_count
           FROM projects p LEFT JOIN todos t ON t.project_id = p.id
           GROUP BY p.id
           ORDER BY p.is_inbox DESC, p.name_key, p.id`,
        )
        .all();
      return rows.map((raw) => {
        const row = ProjectSummaryRowSchema.parse(raw);
        return {
          ...toProject(row),
          openTodoCount: row.open_todo_count,
          doneTodoCount: row.done_todo_count,
          highPriorityOpenCount: row.high_priority_open_count,
        };
      });
    },

    find(id) {
      const row = db.query(`SELECT ${COLUMNS} FROM projects WHERE id = ?`).get(id);
      return row === null ? null : toProject(ProjectRowSchema.parse(row));
    },

    findInbox() {
      const row = db.query(`SELECT ${COLUMNS} FROM projects WHERE is_inbox = 1`).get();
      return row === null ? null : toProject(ProjectRowSchema.parse(row));
    },

    nameTaken(name, exceptId) {
      const row = db
        .query("SELECT 1 AS taken FROM projects WHERE name_key = ? AND id IS NOT ?")
        .get(nameKey(name), exceptId ?? null);
      return row !== null;
    },

    insert(project) {
      db.query(
        `INSERT INTO projects (id, name, name_key, description, is_inbox, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        project.id,
        project.name,
        nameKey(project.name),
        project.description,
        project.isInbox ? 1 : 0,
        project.createdAt,
        project.updatedAt,
      );
    },

    update(project) {
      db.query(
        "UPDATE projects SET name = ?, name_key = ?, description = ?, updated_at = ? WHERE id = ?",
      ).run(
        project.name,
        nameKey(project.name),
        project.description,
        project.updatedAt,
        project.id,
      );
    },

    delete(id) {
      db.query("DELETE FROM projects WHERE id = ?").run(id);
    },

    listStorageKeys(projectId) {
      return db
        .query("SELECT storage_key FROM files WHERE project_id = ? ORDER BY seq")
        .all(projectId)
        .map((row) => z.object({ storage_key: z.string() }).parse(row).storage_key);
    },
  };
}
