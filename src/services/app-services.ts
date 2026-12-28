import type { Database } from "bun:sqlite";
import type { Config } from "../config/config.ts";
import type { Clock } from "../domain/clock.ts";
import type { IdGenerator } from "../domain/ids.ts";
import type { LinearReader, LinearWriter } from "../sources/linear/types.ts";
import type { FileStore } from "../storage/file-store.ts";
import type { LinearKeyStore } from "../storage/linear-key-store.ts";
import { readDataVersion } from "../storage/db.ts";
import { createFilesRepo } from "../storage/files-repo.ts";
import { createLinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import { createLinksRepo } from "../storage/links-repo.ts";
import { createNotesRepo } from "../storage/notes-repo.ts";
import { createProjectsRepo } from "../storage/projects-repo.ts";
import { createSlackThreadsRepo } from "../storage/slack-threads-repo.ts";
import { createSnapshotsRepo } from "../storage/snapshots-repo.ts";
import { createTodosRepo } from "../storage/todos-repo.ts";
import { createFilesService } from "./files.ts";
import { createLinearCreateService } from "./linear-create.ts";
import { createLinearKeyService } from "./linear-key.ts";
import { createLinearSyncService } from "./linear-sync.ts";
import { createLinksService } from "./links.ts";
import { createNotesService } from "./notes.ts";
import { createOverviewService } from "./overview.ts";
import { createProjectsService } from "./projects.ts";
import { createSlackThreadsService } from "./slack-threads.ts";
import { createSnapshotsService } from "./snapshots.ts";
import { createTodosService } from "./todos.ts";
import type { AppServices } from "./types.ts";

export interface ServiceDeps {
  db: Database;
  files: FileStore;
  ids: IdGenerator;
  clock: Clock;
  config: Config;
  linear: LinearDeps;
}

/** How the Linear reader and writer are made; the key comes from `LINEAR_API_KEY` or `store`. */
export interface LinearDeps {
  /** Where the key saved in the web app is kept. */
  store: LinearKeyStore;
  /** The key in `store` at startup; read only when `LINEAR_API_KEY` is not set. */
  savedKey: string | null;
  makeReader: (apiKey: string) => LinearReader;
  makeWriter: (apiKey: string) => LinearWriter;
}

/** The single wiring point shared by the web and MCP adapters. */
export function createServices(deps: ServiceDeps): AppServices {
  const { db, files: store, ids, clock, config, linear } = deps;
  const projects = createProjectsService({
    repo: createProjectsRepo(db),
    files: store,
    ids,
    clock,
  });
  const linearKey = createLinearKeyService({ ...linear, envKey: config.linearApiKey });
  const reader = linearKey.reader;
  const issues = createLinearIssuesRepo(db);
  const todosRepo = createTodosRepo(db, { linearConfigured: () => reader() !== null });
  const todos = createTodosService({
    repo: todosRepo,
    issues,
    ids,
    clock,
    reader,
    timeoutMs: config.linearTimeoutMs,
  });
  const notes = createNotesService({ repo: createNotesRepo(db), ids, clock });
  const files = createFilesService({
    repo: createFilesRepo(db),
    files: store,
    ids,
    clock,
    uploadLimitBytes: config.uploadLimitBytes,
  });
  const links = createLinksService({ repo: createLinksRepo(db), ids, clock });
  const slackThreads = createSlackThreadsService({
    repo: createSlackThreadsRepo(db),
    projects,
    ids,
    clock,
  });
  const linearSync = createLinearSyncService({
    issues,
    todos: todosRepo,
    projects,
    ids,
    clock,
    reader,
    cacheMs: config.linearCacheMs,
    timeoutMs: config.linearTimeoutMs,
  });
  return {
    projects,
    todos,
    notes,
    snapshots: createSnapshotsService({ repo: createSnapshotsRepo(db), ids, clock }),
    slackThreads,
    files,
    links,
    linearSync,
    linearKey: linearKey.service,
    linearCreate: createLinearCreateService({
      state: issues,
      todos,
      reader,
      writer: linearKey.writer,
      timeoutMs: config.linearTimeoutMs,
      createTimeoutMs: config.linearCreateTimeoutMs,
    }),
    overview: createOverviewService({ projects, todos, notes, files, links, slackThreads }),
    changes: { version: () => readDataVersion(db) },
  };
}
