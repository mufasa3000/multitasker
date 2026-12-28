import type { Clock } from "../domain/clock.ts";
import type { IdGenerator } from "../domain/ids.ts";
import { CLOSED_STATE_TYPES, isRefreshDue } from "../domain/linear-issue.ts";
import { DEFAULT_PRIORITY } from "../domain/todo-priority.ts";
import type { LinearIssueSnapshot } from "../domain/types.ts";
import { LIMITS } from "../domain/validation.ts";
import type { LinearReader } from "../sources/linear/types.ts";
import type { LinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import type { TodosRepo } from "../storage/todos-repo.ts";
import {
  fetchWithin,
  recordIssueFetch,
  retryNotBefore,
  type FetchOutcome,
} from "./linear-fetch.ts";
import type { LinearImportStatus, LinearSyncService, ProjectsService } from "./types.ts";

export interface LinearSyncDeps {
  issues: LinearIssuesRepo;
  todos: TodosRepo;
  projects: Pick<ProjectsService, "inbox">;
  ids: IdGenerator;
  clock: Clock;
  /** The current key's reader; `null` while no Linear API key is configured (sync does nothing). */
  reader: () => LinearReader | null;
  /** How long a snapshot (or an import attempt) counts as recent enough not to fetch again. */
  cacheMs: number;
  /** How long to wait for Linear before giving up on one request. */
  timeoutMs: number;
}

/** `app_state` keys for the import bookkeeping. */
const STATE = {
  attemptedAt: "linear_import_attempted_at",
  succeededAt: "linear_import_succeeded_at",
  error: "linear_import_error",
  retryNotBefore: "linear_import_retry_not_before",
} as const;

/** At most this many issue fetches run at once. */
const REFRESH_CONCURRENCY = 5;

const isOpen = (snapshot: LinearIssueSnapshot): boolean =>
  snapshot.stateType === null || !CLOSED_STATE_TYPES.includes(snapshot.stateType);

const todoTitle = (snapshot: LinearIssueSnapshot, identifier: string): string =>
  snapshot.title.trim().slice(0, LIMITS.todoTitleMax).trim() || identifier;

/** Run `fn` over `items`, at most `limit` at a time, keeping the order of `items`. */
async function inBatches<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += limit) {
    results.push(...(await Promise.all(items.slice(start, start + limit).map(fn))));
  }
  return results;
}

/**
 * Imports the open Linear issues assigned to the key's user as inbox todos, refreshes attached
 * issues whose cache is due, and ticks todos whose issue moved into completed or canceled.
 */
export function createLinearSyncService({
  issues,
  todos,
  projects,
  ids,
  clock,
  reader,
  cacheMs,
  timeoutMs,
}: LinearSyncDeps): LinearSyncService {
  const status = (): LinearImportStatus => ({
    lastImportAt: issues.getState(STATE.succeededAt),
    importError: issues.getState(STATE.error),
  });

  /**
   * Claim the import if it is due, so concurrent syncs (other tabs, the other process) don't all
   * call Linear: due when forced or the last attempt is a cache window old, and never before
   * Linear's Retry-After. Returns the attempt time, or null when not due.
   */
  const claimImport = (force: boolean): string | null =>
    issues.transaction(() => {
      const now = clock.now();
      const notBefore = issues.getState(STATE.retryNotBefore);
      if (notBefore !== null && now.getTime() < new Date(notBefore).getTime()) return null;
      const attemptedAt = issues.getState(STATE.attemptedAt);
      const isDue =
        force || attemptedAt === null || now.getTime() - new Date(attemptedAt).getTime() >= cacheMs;
      if (!isDue) return null;
      issues.setState(STATE.attemptedAt, now.toISOString());
      return now.toISOString();
    });

  /** Store the import outcome; returns how many todos were created. */
  const storeImport = (outcome: FetchOutcome<LinearIssueSnapshot[]>, attemptedAt: string) =>
    issues.transaction(() => {
      if (!outcome.ok) {
        issues.setState(STATE.error, outcome.reason);
        issues.setState(STATE.retryNotBefore, retryNotBefore(attemptedAt, outcome.retryAfterMs));
        return 0;
      }
      const inboxId = projects.inbox().id;
      let imported = 0;
      for (const snapshot of outcome.value.filter(isOpen)) {
        const identifier = snapshot.identifier.toUpperCase();
        if (issues.isSeen(identifier) || issues.findOwner(identifier) !== null) continue;
        const todoId = ids();
        todos.insert({
          id: todoId,
          projectId: inboxId,
          title: todoTitle(snapshot, identifier),
          details: null,
          done: false,
          priority: snapshot.priority ?? DEFAULT_PRIORITY,
          linearIssue: null,
          createdAt: attemptedAt,
          updatedAt: attemptedAt,
        });
        issues.attach({
          todoId,
          identifier,
          url: snapshot.url,
          snapshot: { ...snapshot, identifier, fetchedAt: attemptedAt },
          lastError: null,
          lastAttemptAt: attemptedAt,
          retryNotBefore: null,
          createdAt: attemptedAt,
          updatedAt: attemptedAt,
        });
        issues.markSeen(identifier, attemptedAt);
        imported += 1;
      }
      issues.setState(STATE.succeededAt, attemptedAt);
      issues.setState(STATE.error, null);
      issues.setState(STATE.retryNotBefore, null);
      return imported;
    });

  const importMine = async (linear: LinearReader, force: boolean): Promise<number> => {
    const attemptedAt = claimImport(force);
    if (attemptedAt === null) return 0;
    const outcome = await fetchWithin(() => linear.listMyOpenIssues(), timeoutMs);
    return storeImport(outcome, attemptedAt);
  };

  /** Fetch the due attached issues and store the outcomes; ticks todos on done transitions. */
  const refreshDue = async (linear: LinearReader, todoIds: readonly string[] | undefined) => {
    const now = clock.now();
    const due = issues
      .list({ todoIds: todoIds ?? null, openOnly: todoIds === undefined })
      .filter((record) => isRefreshDue(record, now.getTime(), cacheMs));
    if (due.length === 0) return { refreshed: 0, completed: 0 };
    const attemptedAt = now.toISOString();
    const fetched = await inBatches(due, REFRESH_CONCURRENCY, async (record) => ({
      record,
      outcome: await fetchWithin(() => linear.getIssue(record.identifier), timeoutMs),
    }));
    const store = { issues, todos };
    const completed = issues.transaction(
      () =>
        fetched.filter(({ record, outcome }) =>
          recordIssueFetch(store, record.todoId, record.identifier, outcome, attemptedAt),
        ).length,
    );
    return { refreshed: due.length, completed };
  };

  return {
    configured: () => reader() !== null,

    async sync({ force = false, todoIds } = {}) {
      const linear = reader();
      if (linear === null) return { imported: 0, refreshed: 0, completed: 0, ...status() };
      const imported = await importMine(linear, force);
      const { refreshed, completed } = await refreshDue(linear, todoIds);
      return { imported, refreshed, completed, ...status() };
    },

    status,
  };
}
