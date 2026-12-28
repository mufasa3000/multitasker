import { parseLinearUrl } from "../../domain/linear-url.ts";
import type { TodoLinearIssue } from "../../domain/types.ts";
import type { LinearImportStatus } from "../../services/types.ts";

/** What the Linear controls show: whether a key is configured and how the last import went. */
export interface LinearPanel {
  isConfigured: boolean;
  status: LinearImportStatus;
}

/**
 * The page a sync request comes from, which decides what it refreshes and what its response
 * replaces: the whole dashboard (for the same filter) or a project page's todo list.
 */
export type SyncScope =
  { kind: "dashboard"; projectIds: readonly string[] } | { kind: "project"; projectId: string };

/** The form fields a sync request carries, the way the page's todo actions carry their view. */
function syncFields(scope: SyncScope): Record<string, string> {
  switch (scope.kind) {
    case "dashboard":
      return { view: "dashboard", projects: scope.projectIds.join(",") };
    case "project":
      return { project_id: scope.projectId };
    default: {
      const unexpected: never = scope;
      throw new Error(`Unknown sync scope: ${JSON.stringify(unexpected)}`);
    }
  }
}

const syncTarget = (scope: SyncScope): string =>
  scope.kind === "dashboard" ? "#dashboard" : "#todo-list";

/**
 * Sends one background sync when the page loads. It sits outside the area its response replaces,
 * so swapping that area in does not sync again. Nothing without an API key.
 */
export function LinearAutoSync({ scope, panel }: { scope: SyncScope; panel: LinearPanel }) {
  if (!panel.isConfigured) return null;
  return (
    <div
      class="linear-auto-sync"
      hidden
      hx-post="/linear/sync"
      hx-trigger="load"
      hx-vals={JSON.stringify(syncFields(scope))}
      hx-target={syncTarget(scope)}
      hx-swap="outerHTML"
    ></div>
  );
}

/** `hh:mm` of an instant in the machine's local timezone. */
export function localTime(iso: string): string {
  const instant = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(instant.getHours())}:${pad(instant.getMinutes())}`;
}

/** When the last import finished, or why it failed. */
export function FetchStatus({ status }: { status: LinearImportStatus }) {
  const lastFetched =
    status.lastImportAt === null ? null : (
      <>
        Last fetched <time datetime={status.lastImportAt}>{localTime(status.lastImportAt)}</time>
      </>
    );
  if (status.importError !== null) {
    return (
      <p class="fetch-status">
        <span class="error">Couldn't fetch — {status.importError}</span>
        {lastFetched === null ? null : <> · {lastFetched}</>}
      </p>
    );
  }
  return <p class="fetch-status">{lastFetched ?? "Not fetched yet"}</p>;
}

/**
 * "Fetch my Linear issues" (a forced sync) and how the last import went; disabled with "Linear
 * not configured" and a link to the settings page without an API key. With `oob` it rides along a
 * project page's sync response.
 */
export function LinearFetch({
  scope,
  panel,
  oob = false,
}: {
  scope: SyncScope;
  panel: LinearPanel;
  oob?: boolean;
}) {
  return (
    <div id="linear-fetch" class="linear-fetch" hx-swap-oob={oob ? "true" : undefined}>
      <form
        method="post"
        action="/linear/sync"
        hx-post="/linear/sync"
        hx-target={syncTarget(scope)}
        hx-swap="outerHTML"
        hx-disabled-elt="find button"
      >
        <input type="hidden" name="force" value="1" />
        {Object.entries(syncFields(scope)).map(([name, value]) => (
          <input type="hidden" name={name} value={value} />
        ))}
        {panel.isConfigured ? (
          <button type="submit">Fetch my Linear issues</button>
        ) : (
          <button type="submit" disabled title="Add a Linear API key to fetch your Linear issues">
            Linear not configured
          </button>
        )}
      </form>
      {panel.isConfigured ? (
        <FetchStatus status={panel.status} />
      ) : (
        <p class="fetch-status">
          <a href="/settings">Add an API key</a>
        </p>
      )}
    </div>
  );
}

/**
 * Where the chip links: the issue URL from Linear, else the URL stored when it was attached. Only
 * Linear issue URLs qualify, so a value Linear returned can never become a `javascript:` link.
 */
function issueHref(issue: TodoLinearIssue): string | null {
  const candidates = [issue.snapshot?.url, issue.url];
  return (
    candidates.find((url) => url !== undefined && parseLinearUrl(url)?.kind === "issue") ?? null
  );
}

/** Why the values shown are not current, if they aren't. */
function IssueState({ issue }: { issue: TodoLinearIssue }) {
  const why = issue.reason === null ? "" : ` — ${issue.reason}`;
  switch (issue.state) {
    case "fresh":
      return null;
    case "stale":
      return <span class="linear-state">stale{why}</span>;
    case "couldnt_load":
      return <span class="linear-state error">couldn't load{why}</span>;
    case "not_configured":
      return <span class="linear-state">Linear not configured</span>;
    default: {
      const unexpected: never = issue.state;
      throw new Error(`Unknown Linear state: ${String(unexpected)}`);
    }
  }
}

/** A chain-link icon, drawn in the text colour. */
function LinkIcon() {
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

/** A todo's Linear issue in its edit form: a link icon and `ABC-123 · Title`, linked to the issue (new tab). */
export function LinearIssueLink({ issue }: { issue: TodoLinearIssue }) {
  const title = issue.snapshot?.title;
  const text = title === undefined ? issue.identifier : `${issue.identifier} · ${title}`;
  const href = issueHref(issue);
  const content = (
    <>
      <LinkIcon />
      <span>{text}</span>
    </>
  );
  return href === null ? (
    <span class="linear-link">{content}</span>
  ) : (
    <a class="linear-link" href={href} target="_blank" rel="noopener noreferrer">
      {content}
    </a>
  );
}

/**
 * A todo's Linear issue: `ABC-123 · In Progress · Assignee` linked to the issue (new tab), then
 * "stale — reason", "couldn't load — reason" or "Linear not configured" when not fresh.
 */
export function LinearIssueChip({ issue }: { issue: TodoLinearIssue }) {
  const { snapshot } = issue;
  const text =
    snapshot === null
      ? issue.identifier
      : `${issue.identifier} · ${snapshot.status} · ${snapshot.assignee ?? "Unassigned"}`;
  const href = issueHref(issue);
  return (
    <span class="linear-issue" data-linear-state={issue.state}>
      {href === null ? (
        <span class="linear-chip">{text}</span>
      ) : (
        <a
          class="linear-chip"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={snapshot?.title}
        >
          {text}
        </a>
      )}
      <IssueState issue={issue} />
    </span>
  );
}
