// The only Linear write (see CLAUDE.md principle 1): create an issue for the API key's user. The
// guard test fails if this module gains another operation or calls any other SDK mutation.
import { LinearClient } from "@linear/sdk";
import { linearPriorityFromTodo } from "../../domain/linear-issue.ts";
import { mapLinearErrors, type ErrorMessages } from "./errors.ts";
import { readAllPages } from "./paging.ts";
import { LinearFetchError, type LinearWriter } from "./types.ts";

/** The SDK `WorkflowStateConnection` fields we read; `fetchNext` appends the next page's nodes. */
interface StatePage {
  nodes: { id: string; position: number }[];
  pageInfo: { hasNextPage: boolean };
  fetchNext(): Promise<StatePage>;
}

/** The SDK `Team` fields we read. */
interface TeamFields {
  key: string;
  readonly activeCycleId?: string | undefined;
  states(variables: { first: number; filter: { type: { eq: string } } }): Promise<StatePage>;
}

/** The SDK `IssueCreateInput` fields we set. */
interface CreateInput {
  teamId: string;
  title: string;
  description?: string;
  priority: number;
  assigneeId: string;
  stateId: string;
  cycleId: string;
}

/** The SDK `IssuePayload` fields we read; `issue` is fetched on access. */
interface CreatePayload {
  success: boolean;
  readonly issue: PromiseLike<{ identifier: string; url: string }> | undefined;
}

/** Allowlist of the SDK client methods this module may call: reads, plus `createIssue`. */
interface WriteClient {
  /** The API key's user; every access is a request. */
  readonly viewer: PromiseLike<{ id: string }>;
  team(id: string): Promise<TeamFields>;
  createIssue(input: CreateInput): Promise<CreatePayload>;
}

const PAGE_SIZE = 50;

const WRITE_MESSAGES: ErrorMessages = {
  forbidden: {
    reason: "forbidden",
    message: "the API key may not create issues (it needs the Create issues permission)",
  },
  invalidInput: { reason: "unknown", message: "Linear rejected the issue" },
};

const defaultFactory = (apiKey: string): WriteClient => new LinearClient({ apiKey });

/** The team's first unstarted workflow state (by position), e.g. Todo. */
async function firstUnstartedState(team: TeamFields): Promise<string> {
  const page = await team.states({ first: PAGE_SIZE, filter: { type: { eq: "unstarted" } } });
  await readAllPages(page);
  const [first] = [...page.nodes].sort((a, b) => a.position - b.position);
  if (first === undefined) {
    throw new LinearFetchError("not_found", `${team.key} has no unstarted workflow state`);
  }
  return first.id;
}

export function createLinearWriter(
  apiKey: string,
  clientFactory: (apiKey: string) => WriteClient = defaultFactory,
): LinearWriter {
  const client = clientFactory(apiKey);

  return {
    createMyIssue: ({ teamId, title, description, priority }) =>
      mapLinearErrors(async () => {
        const [viewer, team] = await Promise.all([client.viewer, client.team(teamId)]);
        const cycleId = team.activeCycleId;
        if (cycleId === undefined) {
          throw new LinearFetchError(
            "no_active_cycle",
            `${team.key} has no current cycle, so no issue was created`,
          );
        }
        const payload = await client.createIssue({
          teamId,
          title,
          ...(description === null ? {} : { description }),
          priority: linearPriorityFromTodo(priority),
          assigneeId: viewer.id,
          stateId: await firstUnstartedState(team),
          cycleId,
        });
        const issue = payload.success ? await payload.issue : undefined;
        if (issue === undefined) throw new LinearFetchError("unknown", "Linear created no issue");
        return { identifier: issue.identifier, url: issue.url };
      }, WRITE_MESSAGES),
  };
}
