import type { Database } from "bun:sqlite";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { ensureDataDir, type Config } from "../config/config.ts";
import { systemClock } from "../domain/clock.ts";
import { randomId } from "../domain/ids.ts";
import { createServices } from "../services/app-services.ts";
import type { AppServices, LinearKeySource } from "../services/types.ts";
import { createLinearReader } from "../sources/linear/reader.ts";
import type { LinearReader, LinearWriter } from "../sources/linear/types.ts";
import { createLinearWriter } from "../sources/linear/writer.ts";
import { openDatabase } from "../storage/db.ts";
import { createFileStore } from "../storage/file-store.ts";
import { createKeychainKeyStore, type LinearKeyStore } from "../storage/linear-key-store.ts";

/** The repository root, derived from this file's location. */
export const REPO_ROOT = resolve(import.meta.dir, "../..");

/**
 * Refuse to run unless the working directory is the repository root (FR-8). Bun loads `.env`
 * from the working directory, so any other directory could inject the launch directory's `.env`.
 * `entry` is the entry point's path, used in the message telling how to start it.
 */
export function assertRepoWorkingDirectory(entry: string, cwd: string = process.cwd()): void {
  if (realpathSync(cwd) === realpathSync(REPO_ROOT)) return;
  throw new Error(
    `Multitasker must be started with the repository as working directory: bun --cwd ${REPO_ROOT} ${entry}`,
  );
}

export interface Runtime {
  db: Database;
  services: AppServices;
}

export interface RuntimeOptions {
  /** Makes the Linear reader for a key; injectable so tests never reach Linear. */
  makeReader?: (apiKey: string) => LinearReader;
  /** Makes the Linear writer for a key; injectable so tests never reach Linear. */
  makeWriter?: (apiKey: string) => LinearWriter;
  /** Where a key saved in the web app is kept (default: the OS keychain). */
  keyStore?: LinearKeyStore;
}

/**
 * The wiring both entry points share: data directory, database, file store, Linear key and
 * services on the system clock. Without `LINEAR_API_KEY` it reads the key saved in the web app.
 */
export async function buildRuntime(
  config: Config,
  {
    makeReader = createLinearReader,
    makeWriter = createLinearWriter,
    keyStore = createKeychainKeyStore(config.dataDir),
  }: RuntimeOptions = {},
): Promise<Runtime> {
  ensureDataDir(config);
  const savedKey = config.linearApiKey === null ? await keyStore.get() : null;
  const db = openDatabase(config.dbPath);
  const services = createServices({
    db,
    files: createFileStore(config.filesDir, randomId),
    ids: randomId,
    clock: systemClock,
    config,
    linear: { store: keyStore, savedKey, makeReader, makeWriter },
  });
  return { db, services };
}

const LINEAR_STATE: Record<LinearKeySource, string> = {
  environment: "configured by LINEAR_API_KEY",
  saved: "configured in the web app",
  none: "not configured",
};

/** How the startup line describes Linear; never the key itself. */
export const describeLinear = (services: AppServices): string =>
  LINEAR_STATE[services.linearKey.source()];
