import { PRIORITY_LABELS, TODO_PRIORITIES, summarizeTodos } from "../../domain/todo-priority.ts";
import type { ProjectSummary, SlackThread, TodoWithProject } from "../../domain/types.ts";
import { LIMITS } from "../../domain/validation.ts";
import type { FormState } from "../form.ts";
import { DASHBOARD, Layout } from "../layout.tsx";
import { FormError } from "./form-error.tsx";
import { LinearAutoSync, LinearFetch, type LinearPanel, type SyncScope } from "./linear.tsx";
import { hueStyle } from "./project-colors.ts";
import { DashboardSlack } from "./slack-threads.tsx";
import { PrioritySelect, TodoItem, type TodoView } from "./todos.tsx";

/** Everything the dashboard shows. */
export interface DashboardModel {
  /**
   * Every project (the Unassigned inbox first, then alphabetical), for the filter chips, the add
   * form, the todos' "Project" select and the sidebar.
   */
  projects: ProjectSummary[];
  /** The filter: known project IDs in `projects` order; empty means every project. */
  selected: string[];
  /** The filtered todos, open first, by priority, then creation order. */
  todos: TodoWithProject[];
  /**
   * The open Slack threads that need the owner, for the same filter (by priority, then latest
   * activity), and when Claude last checked Slack.
   */
  slack: { threads: SlackThread[]; lastCheckAt: string | null };
  /** Whether Linear is configured and how the last import of my issues went. */
  linear: LinearPanel;
}

/** What a dashboard sync covers and replaces: the dashboard for the same filter. */
const syncScope = (selected: readonly string[]): SyncScope => ({
  kind: "dashboard",
  projectIds: selected,
});

/** The add form's state: values to show, an optional error, and whether to focus the title. */
export interface DashboardAdd {
  values: Record<string, string>;
  error?: string;
  focus?: boolean;
}

/** `/` or `/?project=a&project=b`: the dashboard URL for a filter. */
export function dashboardHref(projectIds: readonly string[]): string {
  if (projectIds.length === 0) return "/";
  return `/?${projectIds.map((id) => `project=${encodeURIComponent(id)}`).join("&")}`;
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? "" : "s"}`;

export function DashboardPage({
  model,
  add,
  newProject,
}: {
  model: DashboardModel;
  add?: DashboardAdd;
  newProject?: FormState;
}) {
  return (
    <Layout title="Dashboard" nav={{ projects: model.projects, active: DASHBOARD, newProject }}>
      <Dashboard model={model} add={add} />
      <LinearAutoSync scope={syncScope(model.selected)} panel={model.linear} />
    </Layout>
  );
}

/**
 * The dashboard body (`#dashboard`): summary line, "Fetch my Linear issues", project filter, the
 * Slack threads that need the owner, add form, open todos grouped by priority (each heading shows
 * its count) and a collapsed Done section. Every todo action and Linear sync on the dashboard swaps this whole fragment, so the
 * counts always match the list.
 */
export function Dashboard({
  model,
  add,
  error,
}: {
  model: DashboardModel;
  add?: DashboardAdd;
  /** A rejected todo action (e.g. an unknown priority), shown above the list. */
  error?: string;
}) {
  const { projects, selected, todos, slack, linear } = model;
  const view: TodoView = { kind: "dashboard", projectIds: selected };
  const counts = summarizeTodos(todos);
  const open = todos.filter((todo) => !todo.done);
  const done = todos.filter((todo) => todo.done);
  const names = projects.filter((p) => selected.includes(p.id)).map((p) => p.name);
  const scope =
    selected.length === 0
      ? `across ${plural(projects.length, "project")}`
      : `in ${names.join(", ")}`;

  return (
    <div id="dashboard" class="dashboard">
      <header class="page-header">
        <div>
          <h1>Dashboard</h1>
          {projects.length === 0 ? null : (
            <p class="subtitle">
              {plural(counts.openTotal, "open todo")} {scope}
            </p>
          )}
        </div>
        <div class="page-actions">
          <LinearFetch scope={syncScope(selected)} panel={linear} />
        </div>
      </header>
      {projects.length === 0 ? (
        <div class="empty-state">
          <h2>Create your first project</h2>
          <p class="muted">
            Projects hold your todos, notes, files and links. Use <strong>+ New project</strong> in
            the sidebar to add one; its todos will show up here.
          </p>
        </div>
      ) : (
        <>
          <FilterChips projects={projects} selected={selected} />
          <DashboardSlack
            threads={slack.threads}
            lastCheckAt={slack.lastCheckAt}
            projects={projects}
            view={view}
          />
          <QuickAdd projects={projects} selected={selected} add={add} />
          <FormError message={error} />
          {TODO_PRIORITIES.map((priority) => {
            const group = open.filter((todo) => todo.priority === priority);
            if (group.length === 0) return null;
            return (
              <section class="todo-group" data-priority={priority}>
                <h2 class="group-title">
                  <span class={`pill pill-${priority}`}>{PRIORITY_LABELS[priority]}</span>
                  priority <span class="count">{group.length}</span>
                </h2>
                <ul id={`dashboard-${priority}`} class="todo-list">
                  {group.map((todo) => (
                    <TodoItem
                      todo={todo}
                      projects={projects}
                      view={view}
                      projectName={todo.projectName}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          {open.length === 0 ? (
            <p class="empty">Nothing open{selected.length === 0 ? "" : " here"}. All caught up.</p>
          ) : null}
          {done.length === 0 ? null : (
            <details id="dashboard-done-group" data-remember-open="" class="done-group">
              <summary>
                Done <span class="count">{done.length}</span>
              </summary>
              <ul id="dashboard-done" class="todo-list">
                {done.map((todo) => (
                  <TodoItem
                    todo={todo}
                    projects={projects}
                    view={view}
                    projectName={todo.projectName}
                  />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}

/**
 * One chip per project toggling it in or out of the filter, plus "All projects". Plain links,
 * boosted by htmx so filtering swaps the page without a full reload and updates the URL.
 */
function FilterChips({ projects, selected }: { projects: ProjectSummary[]; selected: string[] }) {
  const totalOpen = projects.reduce((sum, project) => sum + project.openTodoCount, 0);
  return (
    <nav class="filter" aria-label="Filter by project" hx-boost="true">
      <a
        href="/"
        class={selected.length === 0 ? "chip is-active" : "chip"}
        aria-current={selected.length === 0 ? "true" : undefined}
      >
        All projects <span class="chip-count">{totalOpen}</span>
      </a>
      {projects.map((project) => {
        const isActive = selected.includes(project.id);
        const next = projects
          .map((p) => p.id)
          .filter((id) => (id === project.id ? !isActive : selected.includes(id)));
        return (
          <a
            href={dashboardHref(next)}
            class={isActive ? "chip chip-project is-active" : "chip chip-project"}
            data-project={project.id}
            aria-current={isActive ? "true" : undefined}
            style={hueStyle(project.id)}
            title={isActive ? `Hide ${project.name}` : `Show ${project.name}`}
          >
            <span class="dot" aria-hidden="true"></span>
            {project.name} <span class="chip-count">{project.openTodoCount}</span>
          </a>
        );
      })}
    </nav>
  );
}

/** Add a todo to any project. Preselects the filtered project when exactly one is shown. */
function QuickAdd({
  projects,
  selected,
  add,
}: {
  projects: ProjectSummary[];
  selected: string[];
  add: DashboardAdd | undefined;
}) {
  const only = selected.length === 1 ? selected[0] : projects.length === 1 ? projects[0]?.id : "";
  const chosen = add?.values.project_id ?? only ?? "";
  const details = add?.values.details ?? "";
  return (
    <form
      method="post"
      action="/todos"
      hx-post="/todos"
      hx-target="#dashboard"
      hx-swap="outerHTML"
      class="quick-add"
    >
      <input type="hidden" name="view" value="dashboard" />
      <input type="hidden" name="projects" value={selected.join(",")} />
      <FormError message={add?.error} />
      <div class="quick-add-row">
        <input
          type="text"
          name="title"
          value={add?.error === undefined ? "" : (add.values.title ?? "")}
          maxlength={LIMITS.todoTitleMax}
          placeholder="Add a todo…  (press N)"
          aria-label="Title"
          data-quick-add=""
          data-focus={add?.focus === true ? "" : undefined}
        />
        <select name="project_id" aria-label="Project">
          <option value="" selected={chosen === ""}>
            Choose project…
          </option>
          {projects.map((project) => (
            <option value={project.id} selected={project.id === chosen}>
              {project.name}
            </option>
          ))}
        </select>
        <PrioritySelect value={add?.values.priority ?? "medium"} />
        <button type="submit">Add</button>
      </div>
      <details open={details !== "" && add?.error !== undefined} class="add-details">
        <summary>+ Details</summary>
        <textarea name="details" maxlength={LIMITS.todoDetailsMax} rows={3} aria-label="Details">
          {add?.error === undefined ? "" : details}
        </textarea>
      </details>
    </form>
  );
}
