import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { SlackThread, SlackThreadWithProject } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";

const SlackThreadRowSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  channel_id: z.string(),
  thread_ts: z.string(),
  latest_ts: z.string(),
  channel_name: z.string(),
  permalink: z.string(),
  title: z.string(),
  summary: z.string(),
  priority: z.enum(["low", "medium", "high"]),
  done: z.number(),
  created_at: z.string(),
  updated_at: z.string(),
});

const SlackThreadWithProjectRowSchema = SlackThreadRowSchema.extend({ project_name: z.string() });

const COLUMNS = [
  "id",
  "project_id",
  "channel_id",
  "thread_ts",
  "latest_ts",
  "channel_name",
  "permalink",
  "title",
  "summary",
  "priority",
  "done",
  "created_at",
  "updated_at",
]
  .map((column) => `s.${column}`)
  .join(", ");

/** Open before done; high, medium, low; then the latest activity first. */
const ORDER =
  "s.done, CASE s.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, " +
  "CAST(s.latest_ts AS REAL) DESC, s.seq DESC";

/** `app_state` key of when Claude last reported a check of Slack. */
const LAST_CHECK_KEY = "slack_last_check_at";

const fromRow = (row: z.infer<typeof SlackThreadRowSchema>): SlackThread => ({
  id: row.id,
  projectId: row.project_id,
  channelId: row.channel_id,
  threadTs: row.thread_ts,
  latestTs: row.latest_ts,
  channelName: row.channel_name,
  permalink: row.permalink,
  title: row.title,
  summary: row.summary,
  priority: row.priority,
  done: row.done === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toThread = (raw: unknown): SlackThread => fromRow(SlackThreadRowSchema.parse(raw));

const toThreadWithProject = (raw: unknown): SlackThreadWithProject => {
  const row = SlackThreadWithProjectRowSchema.parse(raw);
  return { ...fromRow(row), projectName: row.project_name };
};

export interface SlackThreadsRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  projectExists(projectId: string): boolean;
  /** `projectIds: null` means every project; open before done, by priority, latest first. */
  list(filter: {
    projectIds: readonly string[] | null;
    includeDone: boolean;
  }): SlackThreadWithProject[];
  find(id: string): SlackThread | null;
  findByKey(channelId: string, threadTs: string): SlackThread | null;
  insert(thread: SlackThread): void;
  /** Writes every field but the ID, channel, thread ts and creation time. */
  update(thread: SlackThread): void;
  lastCheckAt(): string | null;
  setLastCheckAt(at: string): void;
}

export function createSlackThreadsRepo(db: Database): SlackThreadsRepo {
  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    projectExists: (projectId) =>
      db.query("SELECT 1 AS found FROM projects WHERE id = ?").get(projectId) !== null,

    list({ projectIds, includeDone }) {
      if (projectIds?.length === 0) return [];
      const conditions: string[] = [];
      if (projectIds !== null) {
        conditions.push(`s.project_id IN (${projectIds.map(() => "?").join(", ")})`);
      }
      if (!includeDone) conditions.push("s.done = 0");
      const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
      return db
        .query(
          `SELECT ${COLUMNS}, p.name AS project_name
           FROM slack_threads s JOIN projects p ON p.id = s.project_id
           ${where}
           ORDER BY ${ORDER}`,
        )
        .all(...(projectIds ?? []))
        .map(toThreadWithProject);
    },

    find(id) {
      const row = db.query(`SELECT ${COLUMNS} FROM slack_threads s WHERE s.id = ?`).get(id);
      return row === null ? null : toThread(row);
    },

    findByKey(channelId, threadTs) {
      const row = db
        .query(`SELECT ${COLUMNS} FROM slack_threads s WHERE s.channel_id = ? AND s.thread_ts = ?`)
        .get(channelId, threadTs);
      return row === null ? null : toThread(row);
    },

    insert(thread) {
      db.query(
        `INSERT INTO slack_threads (id, project_id, channel_id, thread_ts, latest_ts, channel_name,
           permalink, title, summary, priority, done, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        thread.id,
        thread.projectId,
        thread.channelId,
        thread.threadTs,
        thread.latestTs,
        thread.channelName,
        thread.permalink,
        thread.title,
        thread.summary,
        thread.priority,
        thread.done ? 1 : 0,
        thread.createdAt,
        thread.updatedAt,
      );
    },

    update(thread) {
      db.query(
        `UPDATE slack_threads SET project_id = ?, latest_ts = ?, channel_name = ?, permalink = ?,
           title = ?, summary = ?, priority = ?, done = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        thread.projectId,
        thread.latestTs,
        thread.channelName,
        thread.permalink,
        thread.title,
        thread.summary,
        thread.priority,
        thread.done ? 1 : 0,
        thread.updatedAt,
        thread.id,
      );
    },

    lastCheckAt() {
      const row = db.query("SELECT value FROM app_state WHERE key = ?").get(LAST_CHECK_KEY);
      return row === null ? null : z.object({ value: z.string() }).parse(row).value;
    },

    setLastCheckAt(at) {
      db.query(
        "INSERT INTO app_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      ).run(LAST_CHECK_KEY, at);
    },
  };
}
