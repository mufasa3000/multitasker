import { DomainError } from "../domain/errors.ts";
import { LinearTeamSchema, NOT_CONFIGURED_REASON } from "../domain/linear-issue.ts";
import type { LinearReader, LinearWriter } from "../sources/linear/types.ts";
import type { LinearIssuesRepo } from "../storage/linear-issues-repo.ts";
import { fetchWithin } from "./linear-fetch.ts";
import type { LinearCreateService, TodosService } from "./types.ts";

export interface LinearCreateDeps {
  /** Where the chosen team is kept (`app_state`). */
  state: Pick<LinearIssuesRepo, "getState" | "setState">;
  todos: Pick<TodosService, "get" | "attachIssue">;
  /** The current key's reader and writer; `null` while no Linear API key is configured. */
  reader: () => LinearReader | null;
  writer: () => LinearWriter | null;
  /** How long to wait for Linear when listing teams. */
  timeoutMs: number;
  /** How long to wait for Linear when creating an issue. */
  createTimeoutMs: number;
}

const TEAM_KEY = "linear_create_team";

const NO_KEY = "Add a Linear API key in Settings to create Linear issues";
const NO_TEAM = "Choose a team for new Linear issues in Settings";
const HAS_ISSUE = "This todo already has a Linear issue";
const CHOOSE_TEAM = "Choose a team";
const NOT_YOUR_TEAM = "That team isn't one of your Linear teams";

export function createLinearCreateService({
  state,
  todos,
  reader,
  writer,
  timeoutMs,
  createTimeoutMs,
}: LinearCreateDeps): LinearCreateService {
  const team = () => {
    const stored = state.getState(TEAM_KEY);
    return stored === null ? null : LinearTeamSchema.parse(JSON.parse(stored));
  };

  const listTeams: LinearCreateService["listTeams"] = async () => {
    const linear = reader();
    if (linear === null) return { ok: false, reason: NOT_CONFIGURED_REASON };
    const outcome = await fetchWithin(() => linear.listMyTeams(), timeoutMs);
    return outcome.ok ? { ok: true, teams: outcome.value } : { ok: false, reason: outcome.reason };
  };

  return {
    team,
    listTeams,

    async chooseTeam(teamId) {
      if (typeof teamId !== "string" || teamId.trim() === "") {
        throw new DomainError("validation", CHOOSE_TEAM, "team_id");
      }
      const result = await listTeams();
      if (!result.ok) {
        throw new DomainError("unavailable", `Couldn't load your Linear teams — ${result.reason}`);
      }
      const chosen = result.teams.find((candidate) => candidate.id === teamId.trim());
      if (chosen === undefined) throw new DomainError("validation", NOT_YOUR_TEAM, "team_id");
      state.setState(TEAM_KEY, JSON.stringify(chosen));
      return chosen;
    },

    async createIssue(todoId) {
      const todo = todos.get(todoId);
      if (todo.linearIssue !== null) throw new DomainError("conflict", HAS_ISSUE);
      const linear = writer();
      if (linear === null) throw new DomainError("validation", NO_KEY);
      const chosen = team();
      if (chosen === null) throw new DomainError("validation", NO_TEAM);

      const outcome = await fetchWithin(
        () =>
          linear.createMyIssue({
            teamId: chosen.id,
            title: todo.title,
            description: todo.details,
            priority: todo.priority,
          }),
        createTimeoutMs,
      );
      if (!outcome.ok) {
        throw new DomainError(
          "unavailable",
          `Couldn't create the Linear issue — ${outcome.reason}`,
        );
      }
      const { identifier, url } = outcome.value;
      try {
        return await todos.attachIssue(todoId, url);
      } catch (error) {
        // The issue exists in Linear now: say so rather than lose track of it.
        if (!(error instanceof DomainError)) throw error;
        throw new DomainError(
          "conflict",
          `Created ${identifier} in Linear, but couldn't attach it — ${error.message}`,
        );
      }
    },
  };
}
