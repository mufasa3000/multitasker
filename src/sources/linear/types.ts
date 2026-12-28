import type { LinearTeam } from "../../domain/linear-issue.ts";
import type { LinearIssueSnapshot, TodoPriority } from "../../domain/types.ts";

/** Linear's read operations. */
export interface LinearReader {
  getIssue(identifier: string): Promise<LinearIssueSnapshot>;
  /** Every issue assigned to the API key's user that is not completed or canceled, all pages. */
  listMyOpenIssues(): Promise<LinearIssueSnapshot[]>;
  /** The teams the API key's user belongs to, by name. */
  listMyTeams(): Promise<LinearTeam[]>;
}

/** A new issue made from a todo. */
export interface NewLinearIssue {
  teamId: string;
  title: string;
  description: string | null;
  priority: TodoPriority;
}

/**
 * The only change Multitasker ever makes in Linear (CLAUDE.md principle 1), done only when the
 * owner clicks "Create Linear issue" in the web app.
 */
export interface LinearWriter {
  /**
   * Create the issue in its team, assigned to the API key's user, in the team's first unstarted
   * state (e.g. Todo) and its current cycle. Refuses, creating nothing, when the team has no
   * current cycle.
   */
  createMyIssue(issue: NewLinearIssue): Promise<{ identifier: string; url: string }>;
}

export type LinearFetchFailure =
  | "not_found"
  | "unauthorized"
  | "forbidden"
  | "no_active_cycle"
  | "rate_limited"
  | "network"
  | "unknown";

export class LinearFetchError extends Error {
  readonly reason: LinearFetchFailure;
  /** Linear's Retry-After in milliseconds, when it sent one (rate limiting only). */
  readonly retryAfterMs: number | undefined;

  constructor(reason: LinearFetchFailure, message: string, retryAfterMs?: number) {
    super(message);
    this.name = "LinearFetchError";
    this.reason = reason;
    this.retryAfterMs = retryAfterMs;
  }
}
