import type { TodoLinearIssue } from "../../domain/types.ts";

/** How tools that return todos describe `linearIssue`; part of their descriptions. */
export const LINEAR_ISSUE_DESCRIPTION =
  "Each todo's linearIssue is its attached Linear issue as last fetched, or null: { identifier, " +
  "url, title, status, assignee, state, reason, fetchedAt }. state is fresh, stale (the values " +
  "are the last ones fetched and reason says why the refresh failed), couldnt_load (no values; " +
  "reason says why) or not_configured (no Linear key). Cite an issue as linear:<identifier>. " +
  "Issues are attached to todos and imported in the owner's web app; no tool changes them.";

/**
 * A todo's Linear issue as Claude sees it: the cached values flattened, or null when the todo has
 * no issue. Values the issue has never been fetched with are null; the link prefers Linear's own
 * URL over the pasted one.
 */
export function toLinearIssueResult(issue: TodoLinearIssue | null) {
  if (issue === null) return null;
  const { snapshot } = issue;
  return {
    identifier: issue.identifier,
    url: snapshot?.url ?? issue.url,
    title: snapshot?.title ?? null,
    status: snapshot?.status ?? null,
    assignee: snapshot?.assignee ?? null,
    state: issue.state,
    reason: issue.reason,
    fetchedAt: snapshot?.fetchedAt ?? null,
  };
}
