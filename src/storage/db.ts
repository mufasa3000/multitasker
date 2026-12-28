import { Database } from "bun:sqlite";
import { migrate } from "./migrate.ts";

/**
 * Open (creating if needed) the SQLite database at `path`, configure it for multi-process use
 * and bring the schema up to date. Always read-write: the app never opens read-only connections.
 */
export function openDatabase(path: string): Database {
  const db = new Database(path, { create: true, readwrite: true });
  db.run("PRAGMA busy_timeout = 5000");
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}

/**
 * SQLite's `data_version` for this connection: it changes only when another connection (another
 * process, e.g. an MCP session) commits, never for this connection's own writes.
 */
export function readDataVersion(db: Database): number {
  const row = db.query<{ data_version: number }, []>("PRAGMA data_version").get();
  return row?.data_version ?? 0;
}

/** Run `fn` inside `BEGIN IMMEDIATE`; commit on success, roll back and rethrow on failure. */
export function withWriteTransaction<T>(db: Database, fn: () => T): T {
  db.run("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.run("COMMIT");
    return result;
  } catch (error) {
    db.run("ROLLBACK");
    throw error;
  }
}
