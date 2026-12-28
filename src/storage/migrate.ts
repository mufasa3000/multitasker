import type { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { withWriteTransaction } from "./db.ts";

const DEFAULT_MIGRATIONS_DIR = join(import.meta.dir, "migrations");
const MIGRATION_FILE = /^(\d+)-.+\.sql$/;

interface Migration {
  version: number;
  path: string;
}

function listMigrations(dir: string): Migration[] {
  const migrations: Migration[] = [];
  for (const name of readdirSync(dir)) {
    const match = MIGRATION_FILE.exec(name);
    if (match?.[1] !== undefined) {
      migrations.push({ version: Number(match[1]), path: join(dir, name) });
    }
  }
  return migrations.sort((a, b) => a.version - b.version);
}

function currentVersion(db: Database): number {
  return db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
}

/**
 * Apply every numbered `.sql` migration above `PRAGMA user_version`, each in its own write
 * transaction, then record its number. Safe to call repeatedly and from several processes: the
 * version is re-read after the write lock is taken.
 */
export function migrate(db: Database, migrationsDir: string = DEFAULT_MIGRATIONS_DIR): void {
  for (const migration of listMigrations(migrationsDir)) {
    withWriteTransaction(db, () => {
      if (currentVersion(db) >= migration.version) return;
      db.run(readFileSync(migration.path, "utf8"));
      db.run(`PRAGMA user_version = ${String(migration.version)}`);
    });
  }
}
