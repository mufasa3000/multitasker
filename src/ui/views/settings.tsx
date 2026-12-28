import type { LinearTeam } from "../../domain/linear-issue.ts";
import type { ProjectSummary } from "../../domain/types.ts";
import { LIMITS } from "../../domain/validation.ts";
import type {
  LinearImportStatus,
  LinearKeySource,
  LinearTeamsResult,
} from "../../services/types.ts";
import { Layout, SETTINGS } from "../layout.tsx";
import { FormError } from "./form-error.tsx";
import { FetchStatus } from "./linear.tsx";

/** What the settings page shows. The key itself is never part of it. */
export interface SettingsModel {
  projects: ProjectSummary[];
  linear: { source: LinearKeySource; status: LinearImportStatus };
  /** The team new issues go to and the teams to choose from; `null` without a key. */
  newIssues: { team: LinearTeam | null; teams: LinearTeamsResult } | null;
}

/** Errors of a rejected submission, by the form it came from. */
export interface SettingsErrors {
  key?: string;
  team?: string;
}

const RESTART_MCP =
  "The MCP server reads the key when Claude starts it: restart it after a change so Claude sees it.";

/** Save (or replace) the key; the field is never pre-filled. */
function KeyForm({ hasKey, error }: { hasKey: boolean; error: string | undefined }) {
  return (
    <form method="post" action="/settings/linear-key" class="key-form">
      <FormError message={error} />
      <label>
        {hasKey ? "New API key" : "API key"}
        <input
          type="password"
          name="api_key"
          maxlength={LIMITS.linearApiKeyMax}
          autocomplete="off"
          spellcheck={false}
          placeholder="lin_api_…"
          required
        />
      </label>
      <button type="submit">{hasKey ? "Replace key" : "Save key"}</button>
    </form>
  );
}

/** Where the key in use comes from, how the last fetch went and how to change the key. */
function LinearKeySettings({
  linear,
  error,
}: {
  linear: SettingsModel["linear"];
  error: string | undefined;
}) {
  switch (linear.source) {
    case "environment":
      return (
        <>
          <p>
            Using the key in <code>LINEAR_API_KEY</code>. To manage the key here, remove{" "}
            <code>LINEAR_API_KEY</code> from <code>.env</code> and from the MCP server's{" "}
            <code>env</code> block, then restart Multitasker.
          </p>
          <FormError message={error} />
          <FetchStatus status={linear.status} />
        </>
      );
    case "saved":
      return (
        <>
          <p>A key is saved in your keychain.</p>
          <FetchStatus status={linear.status} />
          <KeyForm hasKey error={error} />
          <button
            type="button"
            class="danger"
            hx-post="/settings/linear-key/delete"
            hx-confirm="Remove the Linear API key? Multitasker stops fetching from Linear."
          >
            Remove key
          </button>
          <p class="muted">{RESTART_MCP}</p>
        </>
      );
    case "none":
      return (
        <>
          <p>No API key yet, so Linear is off.</p>
          <KeyForm hasKey={false} error={error} />
          <p class="muted">{RESTART_MCP}</p>
        </>
      );
    default: {
      const unexpected: never = linear.source;
      throw new Error(`Unknown Linear key source: ${String(unexpected)}`);
    }
  }
}

/** The team "Create Linear issue" creates issues in, and the form to choose it. */
function NewIssueSettings({
  newIssues: { team, teams },
  error,
}: {
  newIssues: NonNullable<SettingsModel["newIssues"]>;
  error: string | undefined;
}) {
  return (
    <div id="new-issue-settings">
      <h3>New issues</h3>
      <p class="muted">
        "Create Linear issue" in a todo's edit form creates an issue from the todo in this team,
        assigned to you, in the team's current cycle. The key needs the{" "}
        <strong>Create issues</strong> permission for this.
      </p>
      <p>
        {team === null ? (
          "No team chosen yet."
        ) : (
          <>
            New issues go to <strong>{team.name}</strong> ({team.key}).
          </>
        )}
      </p>
      <FormError message={error} />
      {teams.ok ? (
        <form method="post" action="/settings/linear-team" class="key-form">
          <label>
            Team
            <select name="team_id">
              {teams.teams.map((candidate) => (
                <option value={candidate.id} selected={candidate.id === team?.id}>
                  {candidate.name} ({candidate.key})
                </option>
              ))}
            </select>
          </label>
          <button type="submit">Save team</button>
        </form>
      ) : (
        <p class="error">Couldn't load your Linear teams — {teams.reason}</p>
      )}
    </div>
  );
}

/** `/settings`: the Linear API key and the team for new issues. */
export function SettingsPage({
  model,
  errors = {},
}: {
  model: SettingsModel;
  errors?: SettingsErrors;
}) {
  return (
    <Layout title="Settings" nav={{ projects: model.projects, active: SETTINGS }}>
      <header class="page-header">
        <h1>Settings</h1>
      </header>
      <section id="linear-settings" class="settings-section">
        <h2>Linear</h2>
        <p class="muted">
          Create a personal API key in Linear under Settings → Account → Security &amp; access →
          Personal API keys, with the <strong>Read</strong> and <strong>Create issues</strong>{" "}
          permissions only. Multitasker reads your issues and creates one only when you click
          "Create Linear issue" on a todo. "Fetch my Linear issues" imports the issues assigned to
          the key's user. The key is stored in your keychain and never shown again.
        </p>
        <LinearKeySettings linear={model.linear} error={errors.key} />
        {model.newIssues === null ? null : (
          <NewIssueSettings newIssues={model.newIssues} error={errors.team} />
        )}
      </section>
    </Layout>
  );
}
