import { isDoneTransition } from "../domain/linear-issue.ts";
import type { LinearIssueSnapshot } from "../domain/types.ts";
import { LinearFetchError } from "../sources/linear/types.ts";
import type { LinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import type { TodosRepo } from "../storage/todos-repo.ts";

/** The result of one call to Linear; failures carry a reason fit to show. */
export type FetchOutcome<T> =
  { ok: true; value: T } | { ok: false; reason: string; retryAfterMs: number | undefined };

const UNEXPECTED_FAILURE = "Linear request failed";

class LinearTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Linear did not respond within ${String(timeoutMs / 1000)} seconds`);
    this.name = "LinearTimeoutError";
  }
}

/**
 * Call Linear, giving up after `timeoutMs`; never rejects. Unexpected errors become a generic
 * reason so nothing from them (which might echo request headers) is ever shown.
 */
export async function fetchWithin<T>(
  request: () => Promise<T>,
  timeoutMs: number,
): Promise<FetchOutcome<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new LinearTimeoutError(timeoutMs));
    }, timeoutMs);
  });
  try {
    return { ok: true, value: await Promise.race([request(), timeout]) };
  } catch (error) {
    const known = error instanceof LinearFetchError || error instanceof LinearTimeoutError;
    return {
      ok: false,
      reason: known ? error.message : UNEXPECTED_FAILURE,
      retryAfterMs: error instanceof LinearFetchError ? error.retryAfterMs : undefined,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** The instant Linear's Retry-After points to, counted from the attempt; null without one. */
export const retryNotBefore = (attemptedAt: string, retryAfterMs: number | undefined) =>
  retryAfterMs === undefined
    ? null
    : new Date(new Date(attemptedAt).getTime() + retryAfterMs).toISOString();

export interface IssueStore {
  issues: LinearIssuesRepo;
  todos: TodosRepo;
}

/**
 * Store the outcome of fetching `identifier` for `todoId` and, when the issue moved into
 * completed or canceled, tick the todo. Run inside a write transaction. Does nothing if the todo
 * no longer has that issue (detached or replaced meanwhile). Returns whether the todo was ticked.
 */
export function recordIssueFetch(
  { issues, todos }: IssueStore,
  todoId: string,
  identifier: string,
  outcome: FetchOutcome<LinearIssueSnapshot>,
  attemptedAt: string,
): boolean {
  const current = issues.findByTodo(todoId);
  if (current?.identifier !== identifier) return false;
  if (!outcome.ok) {
    issues.recordFailure(
      todoId,
      outcome.reason,
      attemptedAt,
      retryNotBefore(attemptedAt, outcome.retryAfterMs),
    );
    return false;
  }
  const snapshot = { ...outcome.value, fetchedAt: attemptedAt };
  issues.recordSuccess(todoId, snapshot, attemptedAt);
  if (!isDoneTransition(current.snapshot, snapshot)) return false;
  const todo = todos.find(todoId);
  if (todo === null || todo.done) return false;
  todos.update({ ...todo, done: true, updatedAt: attemptedAt });
  return true;
}
