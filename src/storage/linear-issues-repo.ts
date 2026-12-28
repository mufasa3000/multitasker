import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { LinearIssueRecord } from "../domain/linear-issue.ts";
import type { LinearIssueSnapshot } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";

const LinearIssueSnapshotSchema = z.object({
  identifier: z.string(),
  url: z.string(),
  title: z.string(),
  status: z.string(),
  stateType: z.string().nullable(),
  assignee: z.string().nullable(),
  priority: z.enum(["low", "medium", "high"]).nullable(),
  fetchedAt: z.string(),
});

/** The `todo_linear_issues` columns, as selected by this repo and joined by the todos repo. */
export const LinearIssueRowSchema = z.object({
  todo_id: z.string(),
  identifier: z.string(),
  url: z.string(),
  snapshot_json: z.string().nullable(),
  last_error: z.string().nullable(),
  last_attempt_at: z.string().nullable(),
  retry_not_before: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const LINEAR_ISSUE_COLUMNS = Object.keys(LinearIssueRowSchema.shape);

const parseSnapshot = (json: string | null): LinearIssueSnapshot | null =>
  json === null ? null : LinearIssueSnapshotSchema.parse(JSON.parse(json));

export const toLinearIssueRecord = (
  row: z.infer<typeof LinearIssueRowSchema>,
): LinearIssueRecord => ({
  todoId: row.todo_id,
  identifier: row.identifier,
  url: row.url,
  snapshot: parseSnapshot(row.snapshot_json),
  lastError: row.last_error,
  lastAttemptAt: row.last_attempt_at,
  retryNotBefore: row.retry_not_before,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toRecord = (raw: unknown): LinearIssueRecord =>
  toLinearIssueRecord(LinearIssueRowSchema.parse(raw));

const OwnerRowSchema = z.object({
  todo_id: z.string(),
  todo_title: z.string(),
  project_name: z.string(),
});

const COLUMNS = LINEAR_ISSUE_COLUMNS.map((column) => `li.${column}`).join(", ");

/** The todo an issue is attached to, for the "already attached" message. */
export interface LinearIssueOwner {
  todoId: string;
  todoTitle: string;
  projectName: string;
}

export interface LinearIssueFilter {
  /** Only the issues of these todos; `null` means every todo. */
  todoIds: readonly string[] | null;
  /** Leave out the issues of done todos. */
  openOnly: boolean;
}

/** Todos' Linear issues, the identifiers ever imported or attached, and import bookkeeping. */
export interface LinearIssuesRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  findByTodo(todoId: string): LinearIssueRecord | null;
  findOwner(identifier: string): LinearIssueOwner | null;
  /** Attached issues in their todos' creation order. */
  list(filter: LinearIssueFilter): LinearIssueRecord[];
  /** Attach `record.identifier` to `record.todoId`, replacing the todo's previous issue. */
  attach(record: LinearIssueRecord): void;
  detach(todoId: string): void;
  /** Store a successful fetch: new snapshot, error and Retry-After cleared. */
  recordSuccess(todoId: string, snapshot: LinearIssueSnapshot, attemptedAt: string): void;
  /** Store a failed fetch: reason recorded, last snapshot kept, `retryNotBefore` as given. */
  recordFailure(
    todoId: string,
    reason: string,
    attemptedAt: string,
    retryNotBefore: string | null,
  ): void;
  /** Whether the identifier was ever imported or attached (deleting the todo keeps it seen). */
  isSeen(identifier: string): boolean;
  /** Record the identifier as seen; the first time is kept. */
  markSeen(identifier: string, at: string): void;
  getState(key: string): string | null;
  /** Store `value` under `key`; `null` removes the key. */
  setState(key: string, value: string | null): void;
}

export function createLinearIssuesRepo(db: Database): LinearIssuesRepo {
  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    findByTodo(todoId) {
      const row = db
        .query(`SELECT ${COLUMNS} FROM todo_linear_issues li WHERE li.todo_id = ?`)
        .get(todoId);
      return row === null ? null : toRecord(row);
    },

    findOwner(identifier) {
      const row = db
        .query(
          `SELECT li.todo_id, t.title AS todo_title, p.name AS project_name
           FROM todo_linear_issues li
           JOIN todos t ON t.id = li.todo_id
           JOIN projects p ON p.id = t.project_id
           WHERE li.identifier = ?`,
        )
        .get(identifier);
      if (row === null) return null;
      const owner = OwnerRowSchema.parse(row);
      return {
        todoId: owner.todo_id,
        todoTitle: owner.todo_title,
        projectName: owner.project_name,
      };
    },

    list({ todoIds, openOnly }) {
      if (todoIds?.length === 0) return [];
      const conditions: string[] = [];
      if (todoIds !== null) conditions.push(`li.todo_id IN (${todoIds.map(() => "?").join(", ")})`);
      if (openOnly) conditions.push("t.done = 0");
      const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
      return db
        .query(
          `SELECT ${COLUMNS} FROM todo_linear_issues li JOIN todos t ON t.id = li.todo_id
           ${where} ORDER BY t.seq`,
        )
        .all(...(todoIds ?? []))
        .map(toRecord);
    },

    attach(record) {
      db.query("DELETE FROM todo_linear_issues WHERE todo_id = ?").run(record.todoId);
      db.query(
        `INSERT INTO todo_linear_issues (todo_id, identifier, url, snapshot_json,
           snapshot_fetched_at, last_error, last_attempt_at, retry_not_before, created_at,
           updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        record.todoId,
        record.identifier,
        record.url,
        record.snapshot === null ? null : JSON.stringify(record.snapshot),
        record.snapshot?.fetchedAt ?? null,
        record.lastError,
        record.lastAttemptAt,
        record.retryNotBefore,
        record.createdAt,
        record.updatedAt,
      );
    },

    detach(todoId) {
      db.query("DELETE FROM todo_linear_issues WHERE todo_id = ?").run(todoId);
    },

    recordSuccess(todoId, snapshot, attemptedAt) {
      db.query(
        `UPDATE todo_linear_issues SET snapshot_json = ?, snapshot_fetched_at = ?,
           last_error = NULL, last_attempt_at = ?, retry_not_before = NULL WHERE todo_id = ?`,
      ).run(JSON.stringify(snapshot), snapshot.fetchedAt, attemptedAt, todoId);
    },

    recordFailure(todoId, reason, attemptedAt, retryNotBefore) {
      db.query(
        `UPDATE todo_linear_issues SET last_error = ?, last_attempt_at = ?, retry_not_before = ?
         WHERE todo_id = ?`,
      ).run(reason, attemptedAt, retryNotBefore, todoId);
    },

    isSeen: (identifier) =>
      db.query("SELECT 1 AS seen FROM linear_seen WHERE identifier = ?").get(identifier) !== null,

    markSeen(identifier, at) {
      db.query(
        "INSERT INTO linear_seen (identifier, first_seen_at) VALUES (?, ?) ON CONFLICT DO NOTHING",
      ).run(identifier, at);
    },

    getState(key) {
      const row = db.query("SELECT value FROM app_state WHERE key = ?").get(key);
      return row === null ? null : z.object({ value: z.string() }).parse(row).value;
    },

    setState(key, value) {
      if (value === null) {
        db.query("DELETE FROM app_state WHERE key = ?").run(key);
        return;
      }
      db.query(
        "INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      ).run(key, value);
    },
  };
}
