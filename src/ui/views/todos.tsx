import { PRIORITY_LABELS, TODO_PRIORITIES, summarizeTodos } from "../../domain/todo-priority.ts";
import type { Project, Todo, TodoLinearIssue, TodoPriority } from "../../domain/types.ts";
import { LIMITS } from "../../domain/validation.ts";
import type { FormState } from "../form.ts";
import { FormError } from "./form-error.tsx";
import { LinearIssueChip, LinearIssueLink } from "./linear.tsx";
import { hueStyle } from "./project-colors.ts";

/**
 * Where a todo is shown, which decides what its controls swap: the project page's todo list, or
 * the whole dashboard (re-rendered for the same project filter).
 */
export type TodoView = { kind: "project" } | { kind: "dashboard"; projectIds: readonly string[] };

export const PROJECT_VIEW: TodoView = { kind: "project" };

/** A project as the todo edit form's "Project" select offers it. */
export type ProjectOption = Pick<Project, "id" | "name">;

/** The element a todo action re-renders: the project page's todo list or the whole dashboard. */
export function listSelector(view: TodoView): string {
  switch (view.kind) {
    case "project":
      return "#todo-list";
    case "dashboard":
      return "#dashboard";
    default: {
      const unexpected: never = view;
      throw new Error(`Unknown todo view: ${JSON.stringify(unexpected)}`);
    }
  }
}

/** Target, swap and (on the dashboard) the view and filter sent along with a todo action. */
function listTarget(view: TodoView): Record<string, string> {
  return { "hx-target": listSelector(view), "hx-swap": "outerHTML", ...viewVals(view) };
}

/** `hx-vals` telling the server a request came from the dashboard and with which filter. */
function viewVals(view: TodoView): Record<string, string> {
  if (view.kind !== "dashboard") return {};
  return { "hx-vals": JSON.stringify({ view: "dashboard", projects: view.projectIds.join(",") }) };
}

/** A labelled priority `<select>`; never colour alone (AC-15.6). */
export function PrioritySelect({
  value,
  attrs = {},
}: {
  value: string;
  attrs?: Record<string, string>;
}) {
  const known = TODO_PRIORITIES.find((priority) => priority === value) ?? "medium";
  return (
    <span class={`priority-control pill pill-${known}`}>
      <select name="priority" class="priority" aria-label="Priority" title="Priority" {...attrs}>
        {TODO_PRIORITIES.map((priority) => (
          <option value={priority} selected={priority === value}>
            {PRIORITY_LABELS[priority]}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Small "3 high" style badge. */
export function PriorityCount({ priority, count }: { priority: TodoPriority; count: number }) {
  return (
    <span class={`pill pill-${priority}`}>
      {count} {PRIORITY_LABELS[priority].toLowerCase()}
    </span>
  );
}

/** The project page's todos section: quick-add row plus list. Also the add response fragment. */
export function TodoSection({
  projectId,
  todos,
  projects,
  add,
  focus = false,
}: {
  projectId: string;
  todos: Todo[];
  /** Every project (inbox first), for each todo's "Project" select. */
  projects: readonly ProjectOption[];
  add?: FormState;
  /** Focus the title field after the swap (set after a successful add). */
  focus?: boolean;
}) {
  const details = add?.values.details ?? "";
  return (
    <section id="todos">
      <h2>Todos</h2>
      <form
        method="post"
        action={`/projects/${projectId}/todos`}
        hx-post={`/projects/${projectId}/todos`}
        hx-target="#todos"
        hx-swap="outerHTML"
        class="quick-add"
      >
        <FormError message={add?.error} />
        <div class="quick-add-row">
          <input
            type="text"
            name="title"
            value={add?.values.title ?? ""}
            maxlength={LIMITS.todoTitleMax}
            placeholder="Add a todo…"
            aria-label="Title"
            data-quick-add=""
            data-focus={focus ? "" : undefined}
          />
          <PrioritySelect value={add?.values.priority ?? "medium"} />
          <button type="submit">Add todo</button>
        </div>
        <details open={details !== ""} class="add-details">
          <summary>+ Details</summary>
          <textarea name="details" maxlength={LIMITS.todoDetailsMax} rows={3} aria-label="Details">
            {details}
          </textarea>
        </details>
      </form>
      <TodoList todos={todos} projects={projects} />
    </section>
  );
}

/**
 * Counts, open todos (priority order, as the service returns them) and a collapsed Done section.
 * The response fragment for toggle, priority change and delete on the project page.
 */
export function TodoList({
  todos,
  projects,
  error,
}: {
  todos: Todo[];
  /** Every project (inbox first), for each todo's "Project" select. */
  projects: readonly ProjectOption[];
  error?: string;
}) {
  const open = todos.filter((todo) => !todo.done);
  const done = todos.filter((todo) => todo.done);
  const counts = summarizeTodos(todos);
  return (
    <div id="todo-list">
      <FormError message={error} />
      <p class="todo-summary">
        <span class="count">{counts.openTotal} open</span>
        {TODO_PRIORITIES.map((priority) =>
          counts.open[priority] === 0 ? null : (
            <PriorityCount priority={priority} count={counts.open[priority]} />
          ),
        )}
      </p>
      <ul id="open-todos" class="todo-list">
        {open.map((todo) => (
          <TodoItem todo={todo} projects={projects} />
        ))}
      </ul>
      {open.length === 0 ? <p class="empty">No open todos.</p> : null}
      <details id="project-done" data-remember-open="" class="done-group">
        <summary>
          Done <span class="count">{done.length}</span>
        </summary>
        <ul id="done-todos" class="todo-list">
          {done.map((todo) => (
            <TodoItem todo={todo} projects={projects} />
          ))}
        </ul>
        {done.length === 0 ? <p class="muted">No done todos.</p> : null}
      </details>
    </div>
  );
}

/**
 * One todo: done checkbox, title, project (on the dashboard), Linear issue, details, priority
 * control and an edit panel holding the edit form and delete button; clicking the row opens the
 * edit panel. The response fragment of a
 * rejected edit; a saved edit re-renders the whole list instead (it may have moved or ticked it).
 */
export function TodoItem({
  todo,
  projects,
  edit,
  view = PROJECT_VIEW,
  projectName,
}: {
  todo: Todo;
  /** Every project (inbox first), for the "Project" select. */
  projects: readonly ProjectOption[];
  edit?: FormState;
  view?: TodoView;
  /** Shown as a link to the project, on the dashboard. */
  projectName?: string;
}) {
  const vals = viewVals(view);
  return (
    <li
      id={`todo-${todo.id}`}
      class={`todo priority-${todo.priority}${todo.done ? " is-done" : ""}`}
    >
      <input
        type="checkbox"
        class="todo-check"
        checked={todo.done}
        aria-label={todo.done ? "Mark not done" : "Mark done"}
        hx-post={`/todos/${todo.id}/toggle`}
        {...listTarget(view)}
      />
      <div class="todo-body">
        <span class="todo-title">{todo.title}</span>
        {projectName === undefined ? null : (
          <a
            class="project-chip"
            href={`/projects/${todo.projectId}`}
            style={hueStyle(todo.projectId)}
          >
            {projectName}
          </a>
        )}
        {todo.linearIssue === null ? null : <LinearIssueChip issue={todo.linearIssue} />}
        {todo.details === null ? null : <p class="text">{todo.details}</p>}
      </div>
      <PrioritySelect
        value={todo.priority}
        attrs={{
          "hx-post": `/todos/${todo.id}/priority`,
          "hx-trigger": "change",
          ...listTarget(view),
        }}
      />
      <details open={edit !== undefined} class="todo-edit">
        {/* Empty and stretched over the whole row (styles.ts), so clicking the todo opens it. */}
        <summary aria-label={`Edit todo “${todo.title}”`}></summary>
        <div class="edit-panel">
          <form
            method="post"
            action={`/todos/${todo.id}`}
            hx-post={`/todos/${todo.id}`}
            hx-target={`#todo-${todo.id}`}
            hx-swap="outerHTML"
            {...vals}
          >
            <FormError message={edit?.error} />
            <TodoFields
              title={edit?.values.title ?? todo.title}
              details={edit?.values.details ?? todo.details ?? ""}
              issue={todo.linearIssue}
              linearUrl={edit?.values.linear_url ?? todo.linearIssue?.url ?? ""}
              projectId={edit?.values.project_id ?? todo.projectId}
              projects={projects}
            />
            <div class="form-actions">
              <span class="form-buttons">
                <button type="submit">Save</button>
                {todo.linearIssue === null ? (
                  <button
                    type="button"
                    hx-post={`/todos/${todo.id}/create-linear-issue`}
                    hx-target={`#todo-${todo.id}`}
                    hx-swap="outerHTML"
                    hx-disabled-elt="this"
                    title="Save, then create a Linear issue from this todo: assigned to you, in the current cycle"
                    {...vals}
                  >
                    Create Linear issue
                  </button>
                ) : null}
              </span>
              <button
                type="button"
                class="danger"
                hx-post={`/todos/${todo.id}/delete`}
                {...listTarget(view)}
                hx-confirm={`Delete the todo “${todo.title}”?`}
              >
                Delete todo
              </button>
            </div>
          </form>
        </div>
      </details>
    </li>
  );
}

/**
 * The edit form's fields. An empty "Linear issue URL" detaches the issue; "Project" moves the
 * todo (the inbox is listed first, as `projects` comes from the projects service).
 */
function TodoFields({
  title,
  details,
  issue,
  linearUrl,
  projectId,
  projects,
}: {
  title: string;
  details: string;
  issue: TodoLinearIssue | null;
  linearUrl: string;
  projectId: string;
  projects: readonly ProjectOption[];
}) {
  return (
    <>
      <label>
        Title
        <input type="text" name="title" value={title} maxlength={LIMITS.todoTitleMax} />
      </label>
      <label>
        Details
        <textarea name="details" maxlength={LIMITS.todoDetailsMax} rows={3}>
          {details}
        </textarea>
      </label>
      <div class="edit-row">
        <LinearField issue={issue} value={linearUrl} />
        <label>
          Project
          <select name="project_id">
            {projects.map((project) => (
              <option value={project.id} selected={project.id === projectId}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}

/**
 * The "Linear issue URL" field. With an issue attached it shows the issue as a link, and the field
 * opens behind "Edit": open from the start when a rejected edit typed another URL. The closed
 * field is still submitted, so saving keeps the issue.
 */
function LinearField({ issue, value }: { issue: TodoLinearIssue | null; value: string }) {
  const field = (
    <label>
      Linear issue URL
      <input
        type="text"
        name="linear_url"
        value={value}
        maxlength={LIMITS.linkUrlMax}
        inputmode="url"
        placeholder="https://linear.app/…/issue/ABC-123"
      />
    </label>
  );
  if (issue === null) return field;
  return (
    <div>
      <span class="field-label">Linear issue</span>
      <div class="linear-field">
        <LinearIssueLink issue={issue} />
        <details class="linear-url-edit" open={value !== issue.url} data-focus-on-open>
          <summary class="btn">Edit</summary>
          {field}
        </details>
      </div>
    </div>
  );
}
