import type { Database } from "bun:sqlite";
import { z } from "zod";
import { toTodoLinearIssue } from "../domain/linear-issue.ts";
import type { Todo, TodoLinearIssue, TodoWithProject } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";
import {
  LINEAR_ISSUE_COLUMNS,
  LinearIssueRowSchema,
  toLinearIssueRecord,
} from "./linear-issues-repo.ts";

const TodoRowSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  title: z.string(),
  details: z.string().nullable(),
  done: z.number(),
  priority: z.enum(["low", "medium", "high"]),
  created_at: z.string(),
  updated_at: z.string(),
});

const TodoWithProjectRowSchema = TodoRowSchema.extend({ project_name: z.string() });

const TODO_COLUMNS = [
  "id",
  "project_id",
  "title",
  "details",
  "done",
  "priority",
  "created_at",
  "updated_at",
];

/** Todo columns plus the attached issue's columns as `li_<column>` (null when none). */
const SELECT_COLUMNS = [
  ...TODO_COLUMNS.map((column) => `t.${column}`),
  ...LINEAR_ISSUE_COLUMNS.map((column) => `li.${column} AS li_${column}`),
].join(", ");
const FROM = "todos t LEFT JOIN todo_linear_issues li ON li.todo_id = t.id";

/** Open before done; high, medium, low; then creation order (FR-9). */
const ORDER = "t.done, CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, t.seq";

const JoinedRowSchema = z.record(z.string(), z.unknown());

const fromRow = (
  row: z.infer<typeof TodoRowSchema>,
  linearIssue: TodoLinearIssue | null,
): Todo => ({
  id: row.id,
  projectId: row.project_id,
  title: row.title,
  details: row.details,
  done: row.done === 1,
  priority: row.priority,
  linearIssue,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export interface TodosRepoOptions {
  /** Whether a Linear API key is configured now; decides the attached issues' state. */
  linearConfigured?: () => boolean;
}

export interface ListAcrossFilter {
  /** Only these projects; `null` means every project. */
  projectIds: readonly string[] | null;
  includeDone: boolean;
}

export interface TodosRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  projectExists(projectId: string): boolean;
  /** Open todos first, then done todos; each by priority (high first), then creation order. */
  list(projectId: string): Todo[];
  /** Todos of several projects with their project names, in `list` order. */
  listAcross(filter: ListAcrossFilter): TodoWithProject[];
  find(id: string): Todo | null;
  /** Insert the todo's own columns; its `linearIssue` is stored by the Linear issues repo. */
  insert(todo: Todo): void;
  /** Update project, title, details, done, priority and updatedAt. */
  update(todo: Todo): void;
  delete(id: string): void;
}

export function createTodosRepo(db: Database, options: TodosRepoOptions = {}): TodosRepo {
  const linearConfigured = options.linearConfigured ?? (() => false);

  const linearIssueOf = (raw: unknown): TodoLinearIssue | null => {
    const row = JoinedRowSchema.parse(raw);
    if (row.li_todo_id === null || row.li_todo_id === undefined) return null;
    const issue = LinearIssueRowSchema.parse(
      Object.fromEntries(LINEAR_ISSUE_COLUMNS.map((column) => [column, row[`li_${column}`]])),
    );
    return toTodoLinearIssue(toLinearIssueRecord(issue), linearConfigured());
  };

  const toTodo = (raw: unknown): Todo => fromRow(TodoRowSchema.parse(raw), linearIssueOf(raw));

  const toTodoWithProject = (raw: unknown): TodoWithProject => {
    const row = TodoWithProjectRowSchema.parse(raw);
    return { ...fromRow(row, linearIssueOf(raw)), projectName: row.project_name };
  };

  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    projectExists: (projectId) =>
      db.query("SELECT 1 AS found FROM projects WHERE id = ?").get(projectId) !== null,

    list: (projectId) =>
      db
        .query(`SELECT ${SELECT_COLUMNS} FROM ${FROM} WHERE t.project_id = ? ORDER BY ${ORDER}`)
        .all(projectId)
        .map(toTodo),

    listAcross({ projectIds, includeDone }) {
      if (projectIds?.length === 0) return [];
      const conditions: string[] = [];
      if (projectIds !== null) {
        conditions.push(`t.project_id IN (${projectIds.map(() => "?").join(", ")})`);
      }
      if (!includeDone) conditions.push("t.done = 0");
      const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
      return db
        .query(
          `SELECT ${SELECT_COLUMNS}, p.name AS project_name
           FROM ${FROM} JOIN projects p ON p.id = t.project_id
           ${where}
           ORDER BY ${ORDER}`,
        )
        .all(...(projectIds ?? []))
        .map(toTodoWithProject);
    },

    find(id) {
      const row = db.query(`SELECT ${SELECT_COLUMNS} FROM ${FROM} WHERE t.id = ?`).get(id);
      return row === null ? null : toTodo(row);
    },

    insert(todo) {
      db.query(
        `INSERT INTO todos (id, project_id, title, details, done, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        todo.id,
        todo.projectId,
        todo.title,
        todo.details,
        todo.done ? 1 : 0,
        todo.priority,
        todo.createdAt,
        todo.updatedAt,
      );
    },

    update(todo) {
      db.query(
        `UPDATE todos SET project_id = ?, title = ?, details = ?, done = ?, priority = ?,
           updated_at = ? WHERE id = ?`,
      ).run(
        todo.projectId,
        todo.title,
        todo.details,
        todo.done ? 1 : 0,
        todo.priority,
        todo.updatedAt,
        todo.id,
      );
    },

    delete(id) {
      db.query("DELETE FROM todos WHERE id = ?").run(id);
    },
  };
}
