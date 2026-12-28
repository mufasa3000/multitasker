import { afterEach, expect } from "bun:test";
import { fakeLinearReader, linearDeps, linearIssue } from "../../../test/fake-linear.ts";
import { fixedClock, makeTempDir, openTestDb, sequentialIds } from "../../../test/helpers.ts";
import { connectTestClient, type TestClient } from "../../../test/mcp-harness.ts";
import { loadConfig, type Config } from "../../config/config.ts";
import { createServices } from "../../services/app-services.ts";
import type { AppServices } from "../../services/types.ts";
import { LinearFetchError, type LinearReader } from "../../sources/linear/types.ts";
import { createFileStore } from "../../storage/file-store.ts";

/** Shared setup for MCP tool tests: real services on a temporary database and a fixed clock. */

type ToolResult = Awaited<ReturnType<TestClient["callTool"]>>;

const open: TestClient[] = [];

/** The instant `realServices`' clock starts at. */
export const START = "2026-03-01T10:00:00.000Z";

afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.close()));
});

export interface RealServicesOptions {
  /** The Linear reader to use; `null` (default) means Linear is not configured. */
  linear?: LinearReader | null;
  /** Overrides applied to the loaded config, e.g. a short `linearTimeoutMs`. */
  config?: Partial<Config>;
}

export function realServices({ linear = null, config: overrides = {} }: RealServicesOptions = {}): {
  services: AppServices;
  config: Config;
  clock: ReturnType<typeof fixedClock>;
} {
  const dir = makeTempDir();
  const config = { ...loadConfig({ MULTITASKER_DATA_DIR: dir }, dir), ...overrides };
  const clock = fixedClock(START);
  const services = createServices({
    db: openTestDb(dir),
    files: createFileStore(dir, sequentialIds("k")),
    ids: sequentialIds("x"),
    clock,
    config,
    linear: linearDeps(linear).deps,
  });
  return { services, config, clock };
}

/** Connect a harness client; it is closed after the current test. */
export async function connect(services: AppServices, config: Config): Promise<TestClient> {
  const client = await connectTestClient(services, config);
  open.push(client);
  return client;
}

/** The single text block of a tool result. */
export function textOf(result: ToolResult): string {
  const content = result.content;
  expect(content).toHaveLength(1);
  const [block] = content;
  if (block?.type !== "text") throw new Error("expected one text block");
  return block.text;
}

/** The text of every block of a successful tool result; fails on non-text blocks. */
export function textsOf(result: ToolResult): string[] {
  expect(result.isError).toBeFalsy();
  return result.content.map((block) => {
    if (block.type !== "text") throw new Error(`expected a text block, got ${block.type}`);
    return block.text;
  });
}

/** The parsed JSON of a successful tool result. */
export function jsonOf(result: ToolResult): unknown {
  expect(result.isError).toBeFalsy();
  return JSON.parse(textOf(result));
}

/** An issue URL as the owner pastes it; the fake reader's URLs add a title slug. */
export const pastedIssueUrl = (identifier: string): string =>
  `https://linear.app/acme/issue/${identifier}`;

/** The fake reader's URL for an issue (see `linearIssue`). */
const readerIssueUrl = (identifier: string): string => linearIssue(identifier).url;

/** What the tools return as `linearIssue` for each todo of `projectWithLinearIssues`. */
export const LINEAR_ISSUE_RESULTS = {
  fresh: {
    identifier: "ABC-1",
    url: readerIssueUrl("ABC-1"),
    title: "Fresh issue",
    status: "In Review",
    assignee: "Ada",
    state: "fresh",
    reason: null,
    fetchedAt: START,
  },
  stale: {
    identifier: "ABC-2",
    url: readerIssueUrl("ABC-2"),
    title: "Stale issue",
    status: "Todo",
    assignee: null,
    state: "stale",
    reason: "Linear is unreachable",
    fetchedAt: START,
  },
  couldntLoad: {
    identifier: "ABC-3",
    url: pastedIssueUrl("ABC-3"),
    title: null,
    status: null,
    assignee: null,
    state: "couldnt_load",
    reason: "not found in Linear (or no access)",
    fetchedAt: null,
  },
  none: null,
} as const;

/**
 * Real services with a fake Linear reader and one project, "Alpha", whose open todos (all medium
 * priority, in creation order) cover every state of an attached issue: fresh, stale (the last
 * refresh failed), couldn't load (never fetched successfully) and no issue at all. A client is
 * connected once the issues are in place. `linearCalls` records every call made to the reader.
 */
export async function projectWithLinearIssues() {
  const fake = fakeLinearReader({
    issues: {
      "ABC-1": linearIssue("ABC-1", { title: "Fresh issue", status: "In Review" }),
      "ABC-2": linearIssue("ABC-2", {
        title: "Stale issue",
        status: "Todo",
        stateType: "unstarted",
        assignee: null,
      }),
    },
  });
  const { services, config, clock } = realServices({ linear: fake.reader });
  const project = services.projects.create({ name: "Alpha" });
  const todo = (title: string) => services.todos.create(project.id, { title });
  const todos = {
    fresh: todo("Fresh"),
    stale: todo("Stale"),
    couldntLoad: todo("Couldn't load"),
    none: todo("No issue"),
  };
  await services.todos.attachIssue(todos.fresh.id, pastedIssueUrl("ABC-1"));
  await services.todos.attachIssue(todos.stale.id, pastedIssueUrl("ABC-2"));
  await services.todos.attachIssue(todos.couldntLoad.id, pastedIssueUrl("ABC-3"));
  fake.outcomes.issues["ABC-2"] = new LinearFetchError("network", "Linear is unreachable");
  clock.advance(config.linearCacheMs);
  await services.linearSync.sync({ todoIds: [todos.stale.id] });
  const client = await connect(services, config);
  return { services, config, client, project, todos, linearCalls: fake.calls };
}
