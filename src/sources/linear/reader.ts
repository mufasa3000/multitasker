// Linear's read operations (see CLAUDE.md principle 1): three reads and nothing else; the guard
// test fails if that changes.
import { LinearClient } from "@linear/sdk";
import { systemClock } from "../../domain/clock.ts";
import {
  CLOSED_STATE_TYPES,
  todoPriorityFromLinear,
  type LinearTeam,
} from "../../domain/linear-issue.ts";
import type { LinearIssueSnapshot } from "../../domain/types.ts";
import { mapLinearErrors } from "./errors.ts";
import { readAllPages } from "./paging.ts";
import type { LinearReader } from "./types.ts";

interface Named {
  name: string;
}

/** The SDK `WorkflowState` fields we read. */
interface WorkflowStateFields {
  name: string;
  type: string;
}

/** The SDK `Issue` fields we read; `state` and `assignee` are lazily fetched relations. */
interface IssueFields {
  identifier: string;
  url: string;
  title: string;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: number;
  readonly stateId?: string | undefined;
  readonly state: PromiseLike<WorkflowStateFields> | undefined;
  readonly assignee: PromiseLike<Named> | undefined;
}

/** The SDK `IssueConnection` fields we read; `fetchNext` appends the next page's nodes. */
interface IssuePage {
  nodes: IssueFields[];
  pageInfo: { hasNextPage: boolean };
  fetchNext(): Promise<IssuePage>;
}

interface AssignedIssuesVariables {
  first: number;
  filter: { state: { type: { nin: string[] } } };
}

/** The SDK `TeamConnection` fields we read; `fetchNext` appends the next page's nodes. */
interface TeamPage {
  nodes: LinearTeam[];
  pageInfo: { hasNextPage: boolean };
  fetchNext(): Promise<TeamPage>;
}

/** The SDK `User` fields we read. */
interface ViewerFields {
  name: string;
  assignedIssues(variables: AssignedIssuesVariables): Promise<IssuePage>;
  teams(variables: { first: number }): Promise<TeamPage>;
}

/** Allowlist of the SDK client's read methods this module may call. */
interface ReadClient {
  issue(id: string): Promise<IssueFields>;
  /** The API key's user; every access is a request. */
  readonly viewer: PromiseLike<ViewerFields>;
}

const UNKNOWN_STATUS = "Unknown";
const PAGE_SIZE = 100;

const defaultFactory = (apiKey: string): ReadClient => new LinearClient({ apiKey });

const nameOf = async (relation: PromiseLike<Named> | undefined): Promise<string | null> =>
  relation === undefined ? null : (await relation).name;

const stateOf = async (
  relation: PromiseLike<WorkflowStateFields> | undefined,
): Promise<WorkflowStateFields | null> => (relation === undefined ? null : await relation);

export function createLinearReader(
  apiKey: string,
  clientFactory: (apiKey: string) => ReadClient = defaultFactory,
): LinearReader {
  const client = clientFactory(apiKey);
  const fetchedAt = () => systemClock.now().toISOString();

  const toSnapshot = (
    issue: IssueFields,
    state: WorkflowStateFields | null,
    assignee: string | null,
  ): LinearIssueSnapshot => ({
    identifier: issue.identifier,
    url: issue.url,
    title: issue.title,
    status: state?.name ?? UNKNOWN_STATUS,
    stateType: state?.type ?? null,
    assignee,
    priority: todoPriorityFromLinear(issue.priority),
    fetchedAt: fetchedAt(),
  });

  return {
    getIssue: (identifier) =>
      mapLinearErrors(async () => {
        const issue = await client.issue(identifier);
        const [state, assignee] = await Promise.all([stateOf(issue.state), nameOf(issue.assignee)]);
        return toSnapshot(issue, state, assignee);
      }),

    listMyOpenIssues: () =>
      mapLinearErrors(async () => {
        const viewer = await client.viewer;
        const page = await viewer.assignedIssues({
          first: PAGE_SIZE,
          filter: { state: { type: { nin: [...CLOSED_STATE_TYPES] } } },
        });
        await readAllPages(page);
        // Every issue is the viewer's; each workflow state is loaded once, not once per issue.
        const states = new Map<string, Promise<WorkflowStateFields | null>>();
        const stateFor = (issue: IssueFields): Promise<WorkflowStateFields | null> => {
          if (issue.stateId === undefined) return stateOf(issue.state);
          let state = states.get(issue.stateId);
          if (state === undefined) {
            state = stateOf(issue.state);
            states.set(issue.stateId, state);
          }
          return state;
        };
        return Promise.all(
          page.nodes.map(async (issue) => toSnapshot(issue, await stateFor(issue), viewer.name)),
        );
      }),

    listMyTeams: () =>
      mapLinearErrors(async () => {
        const viewer = await client.viewer;
        const page = await viewer.teams({ first: PAGE_SIZE });
        await readAllPages(page);
        return page.nodes
          .map(({ id, key, name }) => ({ id, key, name }))
          .sort((a, b) => a.name.localeCompare(b.name));
      }),
  };
}
