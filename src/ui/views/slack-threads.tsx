import { slackTsToDate } from "../../domain/slack-thread.ts";
import type { SlackThread } from "../../domain/types.ts";
import { ProjectSection } from "./project-page.tsx";
import type { ProjectOption, TodoView } from "./todos.tsx";

/** "18 Dec, 08:56" in the machine's local timezone. */
const timeLabel = (instant: Date) =>
  instant.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** The element a thread action re-renders: the project page's Slack section or the dashboard. */
function threadTarget(view: TodoView, vals: Record<string, string>): Record<string, string> {
  if (view.kind === "project") {
    return { "hx-target": "#slack", "hx-swap": "outerHTML", "hx-vals": JSON.stringify(vals) };
  }
  return {
    "hx-target": "#dashboard",
    "hx-swap": "outerHTML",
    "hx-vals": JSON.stringify({ view: "dashboard", projects: view.projectIds.join(","), ...vals }),
  };
}

/**
 * One thread: a done checkbox, the title linking to the message in Slack (only stored Slack
 * permalinks reach here), where and when it happened, Claude's summary, and the project it is
 * filed under, which files it elsewhere when changed.
 */
export function SlackThreadItem({
  thread,
  projects,
  view,
}: {
  thread: SlackThread;
  /** Every project (inbox first), for the "Project" select. */
  projects: readonly ProjectOption[];
  view: TodoView;
}) {
  const latest = slackTsToDate(thread.latestTs);
  return (
    <li
      id={`slack-${thread.id}`}
      class={`todo slack-thread priority-${thread.priority}${thread.done ? " is-done" : ""}`}
    >
      <input
        type="checkbox"
        class="todo-check"
        checked={thread.done}
        aria-label={thread.done ? "Mark as needing attention" : "Mark handled"}
        title={thread.done ? "Mark as needing attention" : "Mark handled"}
        hx-post={`/slack-threads/${thread.id}/done`}
        {...threadTarget(view, { done: String(!thread.done) })}
      />
      <div class="todo-body">
        <a
          class="todo-title slack-title"
          href={thread.permalink}
          target="_blank"
          rel="noopener noreferrer"
          title="Open in Slack"
        >
          {thread.title}
        </a>
        <span class="slack-meta">
          {thread.channelName} · <time datetime={latest.toISOString()}>{timeLabel(latest)}</time>
        </span>
        <p class="text">{thread.summary}</p>
      </div>
      <select
        name="project_id"
        class="slack-project"
        aria-label={`Project of “${thread.title}”`}
        title="File under project"
        hx-post={`/slack-threads/${thread.id}/project`}
        hx-trigger="change"
        {...threadTarget(view, {})}
      >
        {projects.map((project) => (
          <option value={project.id} selected={project.id === thread.projectId}>
            {project.name}
          </option>
        ))}
      </select>
    </li>
  );
}

/** When Claude last checked Slack, and how to check again. */
function CheckStatus({ lastCheckAt }: { lastCheckAt: string | null }) {
  return (
    <p class="fetch-status">
      {lastCheckAt === null ? (
        "Slack hasn't been checked yet"
      ) : (
        <>
          Checked <time datetime={lastCheckAt}>{timeLabel(new Date(lastCheckAt))}</time>
        </>
      )}{" "}
      · run <code>/what-needs-my-attention</code> in Claude Code to check
    </p>
  );
}

/**
 * The dashboard's Slack panel: the open threads that need the owner (for the project filter), by
 * priority then latest activity, with low-priority ones collapsed, and when Slack was last
 * checked. Part of the `#dashboard` fragment, so every action on it swaps the whole dashboard.
 */
export function DashboardSlack({
  threads,
  lastCheckAt,
  projects,
  view,
}: {
  /** Open threads, ordered by the service. */
  threads: SlackThread[];
  lastCheckAt: string | null;
  projects: readonly ProjectOption[];
  view: TodoView;
}) {
  const shown = threads.filter((thread) => thread.priority !== "low");
  const low = threads.filter((thread) => thread.priority === "low");
  const isFiltered = view.kind === "dashboard" && view.projectIds.length > 0;
  return (
    <section id="dashboard-slack" class="slack-panel" aria-labelledby="dashboard-slack-title">
      <div class="slack-header">
        <h2 id="dashboard-slack-title" class="group-title">
          <span class="slack-mark" aria-hidden="true">
            #
          </span>
          Needs you in Slack <span class="count">{threads.length}</span>
        </h2>
        <CheckStatus lastCheckAt={lastCheckAt} />
      </div>
      {shown.length === 0 ? null : (
        <ul id="dashboard-slack-list" class="todo-list">
          {shown.map((thread) => (
            <SlackThreadItem thread={thread} projects={projects} view={view} />
          ))}
        </ul>
      )}
      {low.length === 0 ? null : (
        <details id="dashboard-slack-low" data-remember-open="" class="done-group">
          <summary>
            Lower priority <span class="count">{low.length}</span>
          </summary>
          <ul class="todo-list">
            {low.map((thread) => (
              <SlackThreadItem thread={thread} projects={projects} view={view} />
            ))}
          </ul>
        </details>
      )}
      {threads.length === 0 && lastCheckAt !== null ? (
        <p class="empty">Nothing in Slack needs you{isFiltered ? " here" : ""}.</p>
      ) : null}
    </section>
  );
}

/**
 * A project page's Slack section: the threads filed under the project, open ones first, handled
 * ones collapsed. Also the response fragment of every thread action on the project page.
 */
export function SlackSection({
  threads,
  projects,
}: {
  /** The project's threads, done included, ordered by the service. */
  threads: SlackThread[];
  projects: readonly ProjectOption[];
}) {
  const view: TodoView = { kind: "project" };
  const open = threads.filter((thread) => !thread.done);
  const done = threads.filter((thread) => thread.done);
  return (
    <ProjectSection id="slack" title="Slack">
      {open.length === 0 ? (
        <p class="muted">
          No Slack threads need you here. Threads from Slack land in Unassigned until you file them
          under a project.
        </p>
      ) : (
        <ul class="todo-list">
          {open.map((thread) => (
            <SlackThreadItem thread={thread} projects={projects} view={view} />
          ))}
        </ul>
      )}
      {done.length === 0 ? null : (
        <details id="slack-done" data-remember-open="" class="done-group">
          <summary>
            Handled <span class="count">{done.length}</span>
          </summary>
          <ul class="todo-list">
            {done.map((thread) => (
              <SlackThreadItem thread={thread} projects={projects} view={view} />
            ))}
          </ul>
        </details>
      )}
    </ProjectSection>
  );
}
