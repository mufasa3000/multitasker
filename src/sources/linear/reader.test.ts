import {
  AuthenticationLinearError,
  FeatureNotAccessibleLinearError,
  ForbiddenLinearError,
  InvalidInputLinearError,
  NetworkLinearError,
  RatelimitedLinearError,
} from "@linear/sdk";
import { describe, expect, test } from "bun:test";
import { createLinearReader } from "./reader.ts";
import { LinearFetchError } from "./types.ts";

type ClientFactory = NonNullable<Parameters<typeof createLinearReader>[1]>;
type StubClient = ReturnType<ClientFactory>;
type StubIssue = Awaited<ReturnType<StubClient["issue"]>>;
type StubConnection = Awaited<ReturnType<Awaited<StubClient["viewer"]>["assignedIssues"]>>;
type StubTeamConnection = Awaited<ReturnType<Awaited<StubClient["viewer"]>["teams"]>>;
type StubTeam = StubTeamConnection["nodes"][number];

const state = (name: string, type: string) => Promise.resolve({ name, type });
const named = (name: string) => Promise.resolve({ name });

const issue = (overrides: Partial<StubIssue> = {}): StubIssue => ({
  identifier: "ABC-123",
  url: "https://linear.app/acme/issue/ABC-123/fix-login",
  title: "Fix login",
  priority: 2,
  state: state("In Progress", "started"),
  assignee: named("Ada Lovelace"),
  ...overrides,
});

/** A connection over `pages` that appends the next page's nodes on `fetchNext`, like the SDK. */
function connection(pages: StubIssue[][], calls: string[]): StubConnection {
  let loaded = 1;
  const conn: StubConnection = {
    nodes: [...(pages[0] ?? [])],
    pageInfo: { hasNextPage: pages.length > 1 },
    fetchNext: () => {
      calls.push(`fetchNext:${String(loaded)}`);
      conn.nodes.push(...(pages[loaded] ?? []));
      loaded += 1;
      conn.pageInfo.hasNextPage = loaded < pages.length;
      return Promise.resolve(conn);
    },
  };
  return conn;
}

/** A team connection over `pages`, appending on `fetchNext` like the SDK. */
function teamConnection(pages: StubTeam[][]): StubTeamConnection {
  let loaded = 1;
  const conn: StubTeamConnection = {
    nodes: [...(pages[0] ?? [])],
    pageInfo: { hasNextPage: pages.length > 1 },
    fetchNext: () => {
      conn.nodes.push(...(pages[loaded] ?? []));
      loaded += 1;
      conn.pageInfo.hasNextPage = loaded < pages.length;
      return Promise.resolve(conn);
    },
  };
  return conn;
}

const noTeams = () => Promise.resolve(teamConnection([]));

/** A stub SDK client: records calls and answers from the given functions. */
function stubClient(overrides: Partial<StubClient> = {}, pages: StubIssue[][] = [[issue()]]) {
  const calls: string[] = [];
  const client: StubClient = {
    issue: (id) => {
      calls.push(`issue:${id}`);
      return Promise.resolve(issue());
    },
    get viewer() {
      calls.push("viewer");
      return Promise.resolve({
        name: "Ada Lovelace",
        assignedIssues: (variables: unknown) => {
          calls.push(`assignedIssues:${JSON.stringify(variables)}`);
          return Promise.resolve(connection(pages, calls));
        },
        teams: noTeams,
      });
    },
  };
  // Copy descriptors, not values: a spread would call (and so record) the overrides' getters.
  Object.defineProperties(client, Object.getOwnPropertyDescriptors(overrides));
  const keys: string[] = [];
  const factory: ClientFactory = (apiKey) => {
    keys.push(apiKey);
    return client;
  };
  return { factory, calls, keys };
}

const failure = (promise: Promise<unknown>) => promise.catch((caught: unknown) => caught);

describe("linear reader", () => {
  test("creates the client with the API key", () => {
    const stub = stubClient();
    createLinearReader("lin_api_test", stub.factory);
    expect(stub.keys).toEqual(["lin_api_test"]);
  });

  test("getIssue maps identifier, url, title, state, assignee and priority", async () => {
    const stub = stubClient();
    const snapshot = await createLinearReader("k", stub.factory).getIssue("ABC-123");
    expect(stub.calls).toEqual(["issue:ABC-123"]);
    expect(snapshot).toEqual({
      identifier: "ABC-123",
      url: "https://linear.app/acme/issue/ABC-123/fix-login",
      title: "Fix login",
      status: "In Progress",
      stateType: "started",
      assignee: "Ada Lovelace",
      priority: "high",
      fetchedAt: expect.any(String) as string,
    });
    expect(Number.isNaN(new Date(snapshot.fetchedAt).getTime())).toBe(false);
  });

  test("Linear's numeric priorities map to todo priorities, none to null", async () => {
    const mapped: unknown[] = [];
    for (const priority of [0, 1, 2, 3, 4]) {
      const stub = stubClient({ issue: () => Promise.resolve(issue({ priority })) });
      mapped.push((await createLinearReader("k", stub.factory).getIssue("A-1")).priority);
    }
    expect(mapped).toEqual([null, "high", "high", "medium", "low"]);
  });

  test("an unassigned issue has a null assignee", async () => {
    const stub = stubClient({
      issue: () =>
        Promise.resolve(issue({ assignee: undefined, state: state("Todo", "unstarted") })),
    });
    const snapshot = await createLinearReader("k", stub.factory).getIssue("ABC-1");
    expect(snapshot).toMatchObject({ assignee: null, status: "Todo", stateType: "unstarted" });
  });

  test("a missing state is reported as Unknown with no state type", async () => {
    const stub = stubClient({ issue: () => Promise.resolve(issue({ state: undefined })) });
    const reader = createLinearReader("k", stub.factory);
    expect(await reader.getIssue("A-1")).toMatchObject({ status: "Unknown", stateType: null });
  });

  test("listMyOpenIssues asks for the viewer's issues that are not completed or canceled", async () => {
    const stub = stubClient();
    const issues = await createLinearReader("k", stub.factory).listMyOpenIssues();
    expect(stub.calls).toEqual([
      "viewer",
      `assignedIssues:${JSON.stringify({
        first: 100,
        filter: { state: { type: { nin: ["completed", "canceled"] } } },
      })}`,
    ]);
    expect(issues).toEqual([
      {
        identifier: "ABC-123",
        url: "https://linear.app/acme/issue/ABC-123/fix-login",
        title: "Fix login",
        status: "In Progress",
        stateType: "started",
        assignee: "Ada Lovelace",
        priority: "high",
        fetchedAt: expect.any(String) as string,
      },
    ]);
  });

  test("listMyOpenIssues follows every page", async () => {
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, n) =>
        issue({ identifier: `ABC-${String(from + n)}`, title: `Issue ${String(from + n)}` }),
      );
    const stub = stubClient({}, [page(1, 3), page(4, 3), page(7, 1)]);
    const issues = await createLinearReader("k", stub.factory).listMyOpenIssues();
    expect(issues.map((i) => i.identifier)).toEqual([
      "ABC-1",
      "ABC-2",
      "ABC-3",
      "ABC-4",
      "ABC-5",
      "ABC-6",
      "ABC-7",
    ]);
    expect(stub.calls.filter((call) => call.startsWith("fetchNext"))).toEqual([
      "fetchNext:1",
      "fetchNext:2",
    ]);
  });

  test("listMyOpenIssues stops when a page adds nothing even if Linear says there is more", async () => {
    const calls: string[] = [];
    const stuck: StubConnection = {
      nodes: [issue()],
      pageInfo: { hasNextPage: true },
      fetchNext: () => {
        calls.push("fetchNext");
        return Promise.resolve(stuck);
      },
    };
    const stub = stubClient({
      get viewer() {
        return Promise.resolve({
          name: "Ada",
          assignedIssues: () => Promise.resolve(stuck),
          teams: noTeams,
        });
      },
    });
    const issues = await createLinearReader("k", stub.factory).listMyOpenIssues();
    expect(issues).toHaveLength(1);
    expect(calls).toEqual(["fetchNext"]);
  });

  test("listMyOpenIssues uses the viewer as assignee and loads each workflow state once", async () => {
    let stateLoads = 0;
    const shared = {
      then: <T>(resolve: (value: { name: string; type: string }) => T) => {
        stateLoads += 1;
        return Promise.resolve(resolve({ name: "Todo", type: "unstarted" }));
      },
    };
    const assigneeLoads: string[] = [];
    const nodes = ["ABC-1", "ABC-2", "ABC-3"].map((identifier): StubIssue => ({
      identifier,
      url: `https://linear.app/acme/issue/${identifier}`,
      title: "T",
      priority: 0,
      stateId: "state-1",
      state: shared,
      get assignee() {
        assigneeLoads.push(identifier);
        return named("Someone else");
      },
    }));
    const stub = stubClient({}, [nodes]);
    const issues = await createLinearReader("k", stub.factory).listMyOpenIssues();
    expect(issues.map((i) => [i.identifier, i.status, i.stateType, i.assignee])).toEqual([
      ["ABC-1", "Todo", "unstarted", "Ada Lovelace"],
      ["ABC-2", "Todo", "unstarted", "Ada Lovelace"],
      ["ABC-3", "Todo", "unstarted", "Ada Lovelace"],
    ]);
    expect(stateLoads).toBe(1);
    expect(assigneeLoads).toEqual([]);
  });

  const cases = [
    [new AuthenticationLinearError(), "unauthorized", "Linear rejected the API key"],
    [new InvalidInputLinearError(), "not_found", "not found in Linear (or no access)"],
    [new ForbiddenLinearError(), "not_found", "not found in Linear (or no access)"],
    [new RatelimitedLinearError(), "rate_limited", "rate-limited by Linear"],
    [new NetworkLinearError(), "network", "Linear is unreachable"],
    [new TypeError("fetch failed"), "network", "Linear is unreachable"],
    [new FeatureNotAccessibleLinearError(), "unknown", "Linear request failed"],
  ] as const;

  for (const [error, reason, message] of cases) {
    test(`maps ${error.constructor.name} to ${reason}`, async () => {
      const stub = stubClient({
        issue: () => Promise.reject(error),
        get viewer() {
          return Promise.reject(error);
        },
      });
      const reader = createLinearReader("k", stub.factory);
      for (const caught of [
        await failure(reader.getIssue("A-1")),
        await failure(reader.listMyOpenIssues()),
      ]) {
        expect(caught).toBeInstanceOf(LinearFetchError);
        expect(caught).toMatchObject({ reason, message, cause: error });
      }
    });
  }

  test("listMyTeams returns every page of the viewer's teams by name", async () => {
    const team = (id: string, key: string, name: string) => ({ id, key, name, extra: true });
    const stub = stubClient({
      get viewer() {
        return Promise.resolve({
          name: "Ada",
          assignedIssues: () => Promise.resolve(connection([], [])),
          teams: () =>
            Promise.resolve(
              teamConnection([[team("t2", "ZED", "Zeta")], [team("t1", "CON", "Consumer")]]),
            ),
        });
      },
    });
    expect(await createLinearReader("k", stub.factory).listMyTeams()).toEqual([
      { id: "t1", key: "CON", name: "Consumer" },
      { id: "t2", key: "ZED", name: "Zeta" },
    ]);
  });

  test("a rate-limit error's Retry-After seconds become retryAfterMs", async () => {
    const error = new RatelimitedLinearError();
    error.retryAfter = 90;
    const stub = stubClient({ issue: () => Promise.reject(error) });
    const caught = await failure(createLinearReader("k", stub.factory).getIssue("A-1"));
    expect(caught).toMatchObject({ reason: "rate_limited", retryAfterMs: 90_000 });
  });

  test("a rate-limit error without Retry-After carries no retryAfterMs", async () => {
    const stub = stubClient({ issue: () => Promise.reject(new RatelimitedLinearError()) });
    const caught = await failure(createLinearReader("k", stub.factory).getIssue("A-1"));
    expect((caught as LinearFetchError).retryAfterMs).toBeUndefined();
  });

  test("a failure loading the issue's state relation is mapped too", async () => {
    const stub = stubClient({
      issue: () => Promise.resolve(issue({ state: Promise.reject(new NetworkLinearError()) })),
    });
    const caught = await failure(createLinearReader("k", stub.factory).getIssue("A-1"));
    expect(caught).toMatchObject({ reason: "network" });
  });

  test("a failure on a later page is mapped too", async () => {
    const stub = stubClient({}, [[issue()], [issue()]]);
    const reader = createLinearReader("k", stub.factory);
    const rejecting = stubClient({
      get viewer() {
        return Promise.resolve({
          name: "Ada",
          assignedIssues: () =>
            Promise.resolve({
              nodes: [issue()],
              pageInfo: { hasNextPage: true },
              fetchNext: () => Promise.reject(new RatelimitedLinearError()),
            }),
          teams: noTeams,
        });
      },
    });
    expect(await reader.listMyOpenIssues()).toHaveLength(2);
    const caught = await failure(createLinearReader("k", rejecting.factory).listMyOpenIssues());
    expect(caught).toMatchObject({ reason: "rate_limited" });
  });
});
