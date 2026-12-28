import type { LinearTeam } from "../src/domain/linear-issue.ts";
import type { LinearIssueSnapshot } from "../src/domain/types.ts";
import type { LinearDeps } from "../src/services/app-services.ts";
import {
  LinearFetchError,
  type LinearReader,
  type LinearWriter,
  type NewLinearIssue,
} from "../src/sources/linear/types.ts";
import type { LinearKeyStore } from "../src/storage/linear-key-store.ts";

/** What the fake answers: a value, a rejection, or a promise that never settles. */
export type FakeOutcome<T> = T | Error | "hang";

const answer = <T>(outcome: FakeOutcome<T>): Promise<T> => {
  if (outcome === "hang") return new Promise<T>(() => undefined);
  if (outcome instanceof Error) return Promise.reject(outcome);
  return Promise.resolve(outcome);
};

/** A Linear issue as the reader returns it; `fetchedAt` is deliberately old. */
export function linearIssue(
  identifier: string,
  overrides: Partial<LinearIssueSnapshot> = {},
): LinearIssueSnapshot {
  return {
    identifier,
    url: `https://linear.app/acme/issue/${identifier}/some-title`,
    title: `Issue ${identifier}`,
    status: "In Progress",
    stateType: "started",
    assignee: "Ada",
    priority: null,
    fetchedAt: "1999-01-01T00:00:00.000Z",
    ...overrides,
  };
}

/**
 * A fake `LinearReader` answering from `outcomes`, which tests may change between calls. Unknown
 * identifiers are "not found". Every call is recorded in `calls`.
 */
export function fakeLinearReader(
  init: {
    issues?: Record<string, FakeOutcome<LinearIssueSnapshot>>;
    mine?: FakeOutcome<LinearIssueSnapshot[]>;
    teams?: FakeOutcome<LinearTeam[]>;
  } = {},
) {
  const calls: string[] = [];
  const outcomes = {
    issues: { ...init.issues },
    mine: init.mine ?? [],
    teams: init.teams ?? [TEAM],
  };
  const reader: LinearReader = {
    getIssue: (identifier) => {
      calls.push(`getIssue:${identifier}`);
      return answer(
        outcomes.issues[identifier] ??
          new LinearFetchError("not_found", "not found in Linear (or no access)"),
      );
    },
    listMyOpenIssues: () => {
      calls.push("listMyOpenIssues");
      return answer(outcomes.mine);
    },
    listMyTeams: () => {
      calls.push("listMyTeams");
      return answer(outcomes.teams);
    },
  };
  return { reader, calls, outcomes };
}

/** The team fake readers list by default. */
export const TEAM: LinearTeam = { id: "team-con", key: "CON", name: "Consumer Growth" };

/**
 * A fake `LinearWriter` answering from `outcomes.create` (by default issue XYZ-900). Every issue
 * it is asked to create is recorded in `created`.
 */
export function fakeLinearWriter(
  init: { create?: FakeOutcome<{ identifier: string; url: string }> } = {},
) {
  const created: NewLinearIssue[] = [];
  const outcomes = {
    create: init.create ?? {
      identifier: "XYZ-900",
      url: "https://linear.app/acme/issue/XYZ-900/new-issue",
    },
  };
  const writer: LinearWriter = {
    createMyIssue: (issue) => {
      created.push(issue);
      return answer(outcomes.create);
    },
  };
  return { writer, created, outcomes };
}

/** The key `linearDeps` saves when given a reader. */
export const SAVED_LINEAR_KEY = "lin_api_saved_test";

/** A `LinearKeyStore` in memory, so tests never touch the keychain; `state.key` is what it holds. */
export function memoryKeyStore(key: string | null = null) {
  const state = { key };
  const store: LinearKeyStore = {
    get: () => Promise.resolve(state.key),
    set: (value) => {
      state.key = value;
      return Promise.resolve();
    },
    remove: () => {
      state.key = null;
      return Promise.resolve();
    },
  };
  return { store, state };
}

/**
 * `createServices`' Linear deps with keys kept in memory. With `reader`, a key is saved and every
 * key reads through `reader`; without, no key is saved and a key saved later reads through an
 * empty fake. Every key writes through `writer`. `keys.key` is the saved key.
 */
export function linearDeps(
  reader: LinearReader | null,
  writer: LinearWriter = fakeLinearWriter().writer,
): { deps: LinearDeps; keys: { key: string | null } } {
  const { store, state } = memoryKeyStore(reader === null ? null : SAVED_LINEAR_KEY);
  const forEveryKey = reader ?? fakeLinearReader().reader;
  return {
    deps: { store, savedKey: state.key, makeReader: () => forEveryKey, makeWriter: () => writer },
    keys: state,
  };
}
