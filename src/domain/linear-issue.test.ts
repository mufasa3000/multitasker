import { describe, expect, test } from "bun:test";
import {
  isDoneTransition,
  isRefreshDue,
  todoPriorityFromLinear,
  toTodoLinearIssue,
  type LinearIssueRecord,
} from "./linear-issue.ts";
import type { LinearIssueSnapshot } from "./types.ts";

const NOW = "2026-03-01T10:00:00.000Z";
const MINUTE = 60_000;
const CACHE_MS = 5 * MINUTE;

const snapshot = (overrides: Partial<LinearIssueSnapshot> = {}): LinearIssueSnapshot => ({
  identifier: "ABC-1",
  url: "https://linear.app/acme/issue/ABC-1/fix-login",
  title: "Fix login",
  status: "In Progress",
  stateType: "started",
  assignee: "Ada",
  priority: "high",
  fetchedAt: NOW,
  ...overrides,
});

const record = (overrides: Partial<LinearIssueRecord> = {}): LinearIssueRecord => ({
  todoId: "t1",
  identifier: "ABC-1",
  url: "https://linear.app/acme/issue/abc-1",
  snapshot: null,
  lastError: null,
  lastAttemptAt: null,
  retryNotBefore: null,
  createdAt: NOW,
  updatedAt: NOW,
  ...overrides,
});

describe("todoPriorityFromLinear", () => {
  test("maps Linear's numeric priority to a todo priority", () => {
    expect([0, 1, 2, 3, 4].map(todoPriorityFromLinear)).toEqual([
      null,
      "high",
      "high",
      "medium",
      "low",
    ]);
  });

  test("an unexpected number has no priority", () => {
    expect(todoPriorityFromLinear(7)).toBeNull();
    expect(todoPriorityFromLinear(-1)).toBeNull();
    expect(todoPriorityFromLinear(1.5)).toBeNull();
  });
});

describe("toTodoLinearIssue", () => {
  test("without a reader the stored values are kept and the state says not configured", () => {
    const stored = record({ snapshot: snapshot(), lastError: "Linear is unreachable" });
    expect(toTodoLinearIssue(stored, false)).toEqual({
      identifier: "ABC-1",
      url: stored.url,
      snapshot: snapshot(),
      state: "not_configured",
      reason: "Linear not configured",
    });
  });

  test("a snapshot without an error is fresh", () => {
    expect(toTodoLinearIssue(record({ snapshot: snapshot() }), true)).toMatchObject({
      state: "fresh",
      reason: null,
    });
  });

  test("an error after a snapshot is stale with the reason", () => {
    expect(
      toTodoLinearIssue(
        record({ snapshot: snapshot(), lastError: "rate-limited by Linear" }),
        true,
      ),
    ).toMatchObject({ state: "stale", reason: "rate-limited by Linear", snapshot: snapshot() });
  });

  test("an error without a snapshot is couldn't load with the reason", () => {
    expect(toTodoLinearIssue(record({ lastError: "not found" }), true)).toMatchObject({
      state: "couldnt_load",
      reason: "not found",
      snapshot: null,
    });
  });

  test("never fetched is couldn't load, not loaded yet", () => {
    expect(toTodoLinearIssue(record(), true)).toMatchObject({
      state: "couldnt_load",
      reason: "not loaded from Linear yet",
    });
  });
});

describe("isRefreshDue", () => {
  const at = (ms: number) => new Date(new Date(NOW).getTime() + ms).toISOString();
  const now = new Date(NOW).getTime();

  test("never fetched is due", () => {
    expect(isRefreshDue(record(), now, CACHE_MS)).toBe(true);
  });

  test("a snapshot younger than the cache window is not due; at the window it is", () => {
    expect(
      isRefreshDue(record({ snapshot: snapshot({ fetchedAt: at(-4 * MINUTE) }) }), now, CACHE_MS),
    ).toBe(false);
    expect(
      isRefreshDue(record({ snapshot: snapshot({ fetchedAt: at(-5 * MINUTE) }) }), now, CACHE_MS),
    ).toBe(true);
  });

  test("a recent failed attempt is not due", () => {
    expect(
      isRefreshDue(record({ lastError: "x", lastAttemptAt: at(-2 * MINUTE) }), now, CACHE_MS),
    ).toBe(false);
    expect(
      isRefreshDue(record({ lastError: "x", lastAttemptAt: at(-6 * MINUTE) }), now, CACHE_MS),
    ).toBe(true);
  });

  test("Retry-After wins when it is later than the cache window", () => {
    const stored = record({
      snapshot: snapshot({ fetchedAt: at(-20 * MINUTE) }),
      lastError: "rate-limited by Linear",
      lastAttemptAt: at(-10 * MINUTE),
      retryNotBefore: at(MINUTE),
    });
    expect(isRefreshDue(stored, now, CACHE_MS)).toBe(false);
    expect(isRefreshDue(stored, now + MINUTE, CACHE_MS)).toBe(true);
  });
});

describe("isDoneTransition", () => {
  test("moving into completed or canceled is a transition", () => {
    for (const type of ["completed", "canceled"]) {
      expect(isDoneTransition(snapshot(), snapshot({ stateType: type }))).toBe(true);
      expect(isDoneTransition(null, snapshot({ stateType: type }))).toBe(true);
      expect(isDoneTransition(snapshot({ stateType: null }), snapshot({ stateType: type }))).toBe(
        true,
      );
    }
  });

  test("staying closed, or any open state, is not", () => {
    expect(
      isDoneTransition(snapshot({ stateType: "completed" }), snapshot({ stateType: "canceled" })),
    ).toBe(false);
    expect(
      isDoneTransition(snapshot({ stateType: "canceled" }), snapshot({ stateType: "completed" })),
    ).toBe(false);
    for (const type of ["backlog", "unstarted", "started", "triage", null]) {
      expect(isDoneTransition(null, snapshot({ stateType: type }))).toBe(false);
    }
  });
});
