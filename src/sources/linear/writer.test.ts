import { ForbiddenLinearError } from "@linear/sdk";
import { describe, expect, test } from "bun:test";
import { createLinearWriter } from "./writer.ts";

type ClientFactory = NonNullable<Parameters<typeof createLinearWriter>[1]>;
type StubClient = ReturnType<ClientFactory>;
type StubTeam = Awaited<ReturnType<StubClient["team"]>>;
type StubStates = Awaited<ReturnType<StubTeam["states"]>>;

const ISSUE = { identifier: "XYZ-9", url: "https://linear.app/acme/issue/XYZ-9/ship-it" };

const statePage = (nodes: StubStates["nodes"]): StubStates => ({
  nodes,
  pageInfo: { hasNextPage: false },
  fetchNext: () => Promise.reject(new Error("no next page")),
});

/** A stub SDK client; `created` holds every createIssue input. */
function stubClient({
  hasCycle = true,
  create = (): ReturnType<StubClient["createIssue"]> =>
    Promise.resolve({ success: true, issue: Promise.resolve(ISSUE) }),
} = {}) {
  const created: unknown[] = [];
  const stateQueries: unknown[] = [];
  const client: StubClient = {
    viewer: Promise.resolve({ id: "user-1" }),
    team: (id) =>
      Promise.resolve({
        key: id === "team-1" ? "CON" : "OTHER",
        activeCycleId: hasCycle ? "cycle-28" : undefined,
        states: (variables) => {
          stateQueries.push(variables);
          return Promise.resolve(
            statePage([
              { id: "state-later", position: 5 },
              { id: "state-todo", position: 1 },
            ]),
          );
        },
      }),
    createIssue: (input) => {
      created.push(input);
      return create();
    },
  };
  return { factory: () => client, created, stateQueries };
}

const NEW_ISSUE = {
  teamId: "team-1",
  title: "Ship it",
  description: "Details",
  priority: "high",
} as const;

const failure = (promise: Promise<unknown>) => promise.catch((caught: unknown) => caught);

describe("linear writer", () => {
  test("creates the issue assigned to the viewer, in the current cycle and first unstarted state", async () => {
    const stub = stubClient();
    const issue = await createLinearWriter("k", stub.factory).createMyIssue(NEW_ISSUE);
    expect(issue).toEqual(ISSUE);
    expect(stub.stateQueries).toEqual([{ first: 50, filter: { type: { eq: "unstarted" } } }]);
    expect(stub.created).toEqual([
      {
        teamId: "team-1",
        title: "Ship it",
        description: "Details",
        priority: 2,
        assigneeId: "user-1",
        stateId: "state-todo",
        cycleId: "cycle-28",
      },
    ]);
  });

  test("a todo without details creates an issue without a description", async () => {
    const stub = stubClient();
    await createLinearWriter("k", stub.factory).createMyIssue({
      ...NEW_ISSUE,
      description: null,
      priority: "low",
    });
    expect(stub.created[0]).not.toHaveProperty("description");
    expect(stub.created[0]).toMatchObject({ priority: 4 });
  });

  test("without a current cycle nothing is created", async () => {
    const stub = stubClient({ hasCycle: false });
    const caught = await failure(createLinearWriter("k", stub.factory).createMyIssue(NEW_ISSUE));
    expect(caught).toMatchObject({
      reason: "no_active_cycle",
      message: "CON has no current cycle, so no issue was created",
    });
    expect(stub.created).toEqual([]);
  });

  test("a key without the Create issues permission gets an explicit message", async () => {
    const stub = stubClient({ create: () => Promise.reject(new ForbiddenLinearError()) });
    const caught = await failure(createLinearWriter("k", stub.factory).createMyIssue(NEW_ISSUE));
    expect(caught).toMatchObject({
      reason: "forbidden",
      message: "the API key may not create issues (it needs the Create issues permission)",
    });
  });

  test("an unsuccessful payload is a failure", async () => {
    const stub = stubClient({
      create: () => Promise.resolve({ success: false, issue: undefined }),
    });
    const caught = await failure(createLinearWriter("k", stub.factory).createMyIssue(NEW_ISSUE));
    expect(caught).toMatchObject({ reason: "unknown", message: "Linear created no issue" });
  });
});
