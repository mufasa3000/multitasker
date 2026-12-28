import { z } from "zod";
import type { LinearIssueSnapshot, TodoLinearIssue, TodoPriority } from "./types.ts";

/** A Linear team as Multitasker keeps it: the team new issues are created in. */
export const LinearTeamSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  name: z.string(),
});
export type LinearTeam = z.infer<typeof LinearTeamSchema>;

/** A todo's attached Linear issue as stored: the cached values and the last fetch attempt. */
export interface LinearIssueRecord {
  todoId: string;
  /** Uppercased, e.g. ABC-123. */
  identifier: string;
  url: string;
  snapshot: LinearIssueSnapshot | null;
  lastError: string | null;
  lastAttemptAt: string | null;
  /** ISO instant before which Linear asked not to be called again (Retry-After), if any. */
  retryNotBefore: string | null;
  createdAt: string;
  updatedAt: string;
}

export const NOT_CONFIGURED_REASON = "Linear not configured";
const NOT_LOADED_REASON = "not loaded from Linear yet";

/** Linear workflow state types that mean the issue is finished. */
export const CLOSED_STATE_TYPES: readonly string[] = ["completed", "canceled"];

const isClosed = (stateType: string | null): boolean =>
  stateType !== null && CLOSED_STATE_TYPES.includes(stateType);

/** Linear's priority (0 none, 1 urgent, 2 high, 3 medium, 4 low) as a todo priority. */
export function todoPriorityFromLinear(priority: number): TodoPriority | null {
  switch (priority) {
    case 1:
    case 2:
      return "high";
    case 3:
      return "medium";
    case 4:
      return "low";
    default:
      return null;
  }
}

/** A todo priority as Linear's priority for a new issue: high 2, medium 3, low 4. */
export function linearPriorityFromTodo(priority: TodoPriority): number {
  switch (priority) {
    case "high":
      return 2;
    case "medium":
      return 3;
    case "low":
      return 4;
    default: {
      const unexpected: never = priority;
      throw new Error(`Unknown todo priority: ${String(unexpected)}`);
    }
  }
}

/** The issue as todos carry it: cached values plus whether they are fresh, stale or missing. */
export function toTodoLinearIssue(
  record: LinearIssueRecord,
  isConfigured: boolean,
): TodoLinearIssue {
  const base = { identifier: record.identifier, url: record.url, snapshot: record.snapshot };
  if (!isConfigured) return { ...base, state: "not_configured", reason: NOT_CONFIGURED_REASON };
  if (record.lastError !== null) {
    return {
      ...base,
      state: record.snapshot === null ? "couldnt_load" : "stale",
      reason: record.lastError,
    };
  }
  if (record.snapshot !== null) return { ...base, state: "fresh", reason: null };
  return { ...base, state: "couldnt_load", reason: NOT_LOADED_REASON };
}

const isWithin = (at: string | null, nowMs: number, windowMs: number): boolean =>
  at !== null && nowMs - new Date(at).getTime() < windowMs;

/**
 * Whether the cached issue should be fetched again: its snapshot (or its last failed attempt) is
 * at least `cacheMs` old and Linear's Retry-After, if any, has passed.
 */
export function isRefreshDue(record: LinearIssueRecord, nowMs: number, cacheMs: number): boolean {
  if (record.retryNotBefore !== null && nowMs < new Date(record.retryNotBefore).getTime()) {
    return false;
  }
  if (isWithin(record.snapshot?.fetchedAt ?? null, nowMs, cacheMs)) return false;
  if (record.lastError !== null && isWithin(record.lastAttemptAt, nowMs, cacheMs)) return false;
  return true;
}

/**
 * Whether a fetch shows the issue moving into a finished state (completed or canceled): the new
 * snapshot is finished and the previous one, if any, was not. Only then is the todo ticked.
 */
export function isDoneTransition(
  previous: LinearIssueSnapshot | null,
  next: LinearIssueSnapshot,
): boolean {
  return isClosed(next.stateType) && !isClosed(previous?.stateType ?? null);
}
