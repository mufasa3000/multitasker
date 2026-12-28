import type { Database } from "bun:sqlite";
import { z } from "zod";
import type { Snapshot, SnapshotSummary } from "../domain/types.ts";
import { withWriteTransaction } from "./db.ts";

const SnapshotSummaryRowSchema = z.object({
  id: z.string(),
  title: z.string(),
  period_start: z.string(),
  period_end: z.string(),
  created_at: z.string(),
});

const SnapshotRowSchema = SnapshotSummaryRowSchema.extend({ body: z.string() });

const SUMMARY_COLUMNS = "id, title, period_start, period_end, created_at";

const toSummary = (raw: unknown): SnapshotSummary => {
  const row = SnapshotSummaryRowSchema.parse(raw);
  return {
    id: row.id,
    title: row.title,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    createdAt: row.created_at,
  };
};

const toSnapshot = (raw: unknown): Snapshot => {
  const { body, ...rest } = SnapshotRowSchema.parse(raw);
  return { ...toSummary(rest), body };
};

export interface SnapshotsRepo {
  /** Run `fn` inside one write transaction (`BEGIN IMMEDIATE` ... `COMMIT`). */
  transaction<T>(fn: () => T): T;
  /** Latest period end first, then newest saved first; bodies are not loaded. */
  list(): SnapshotSummary[];
  find(id: string): Snapshot | null;
  insert(snapshot: Snapshot): void;
  delete(id: string): void;
}

export function createSnapshotsRepo(db: Database): SnapshotsRepo {
  return {
    transaction: (fn) => withWriteTransaction(db, fn),

    list: () =>
      db
        .query(`SELECT ${SUMMARY_COLUMNS} FROM snapshots ORDER BY period_end DESC, seq DESC`)
        .all()
        .map(toSummary),

    find(id) {
      const row = db.query(`SELECT ${SUMMARY_COLUMNS}, body FROM snapshots WHERE id = ?`).get(id);
      return row === null ? null : toSnapshot(row);
    },

    insert(snapshot) {
      db.query(
        `INSERT INTO snapshots (id, title, period_start, period_end, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        snapshot.id,
        snapshot.title,
        snapshot.periodStart,
        snapshot.periodEnd,
        snapshot.body,
        snapshot.createdAt,
      );
    },

    delete(id) {
      db.query("DELETE FROM snapshots WHERE id = ?").run(id);
    },
  };
}
