import type { Child } from "hono/jsx";
import type { Project, ProjectSummary, Todo } from "../../domain/types.ts";
import { LIMITS } from "../../domain/validation.ts";
import type { FormState } from "../form.ts";
import { Layout } from "../layout.tsx";
import { dashboardHref } from "./dashboard.tsx";
import { FormError } from "./form-error.tsx";
import { LinearAutoSync, LinearFetch, type LinearPanel, type SyncScope } from "./linear.tsx";
import { hueStyle } from "./project-colors.ts";
import { TodoSection } from "./todos.tsx";

/** The project-page sections filled in by later units; an absent entry renders an empty placeholder. */
export interface ProjectSections {
  slack?: Child;
  notes?: Child;
  files?: Child;
  links?: Child;
}

/**
 * One titled section of the project page. Section fragments returned to htmx should be a whole
 * `ProjectSection` so they can replace the page's section with `hx-swap="outerHTML"`.
 */
export function ProjectSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children?: Child;
}) {
  return (
    <section id={id}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/**
 * A section's add form, collapsed behind a "+ Add …" button until needed; open when it carries a
 * rejected submission so the message and values are visible.
 */
export function AddForm({
  label,
  open,
  children,
}: {
  label: string;
  open: boolean;
  children?: Child;
}) {
  return (
    <details open={open} class="add-form">
      <summary>+ {label}</summary>
      {children}
    </details>
  );
}

/** What a project page's sync covers and replaces: that project's todo list. */
const syncScope = (project: Project): SyncScope => ({ kind: "project", projectId: project.id });

/**
 * Project name, description and actions (dashboard filter, edit, delete); also the edit fragment.
 * The Unassigned inbox can't be edited or deleted: it offers "Fetch my Linear issues" instead.
 */
export function ProjectHeader({
  project,
  linear,
  edit,
}: {
  project: Project;
  linear: LinearPanel;
  edit?: FormState;
}) {
  return (
    <header id="project-header" class="page-header" style={hueStyle(project.id)}>
      <div>
        <p class="breadcrumbs">
          <a href="/">Dashboard</a> / {project.isInbox ? "Inbox" : "Project"}
        </p>
        <div class="title-row">
          <span class="dot dot-lg" aria-hidden="true"></span>
          <h1>{project.name}</h1>
        </div>
        {project.description === null ? null : <p class="text">{project.description}</p>}
        {project.isInbox ? (
          <>
            <p class="subtitle">
              Todos that don't belong to a project yet, such as your Linear issues. Move one with
              the Project field in its edit form.
            </p>
            <FormError message={edit?.error} />
          </>
        ) : null}
      </div>
      <div class="page-actions">
        {project.isInbox ? <LinearFetch scope={syncScope(project)} panel={linear} /> : null}
        <a class="btn" href={dashboardHref([project.id])}>
          Show on dashboard
        </a>
        {project.isInbox ? null : <ProjectActions project={project} edit={edit} />}
      </div>
    </header>
  );
}

/** "Edit project" (a popover form) and "Delete", for every project but the inbox. */
function ProjectActions({ project, edit }: { project: Project; edit: FormState | undefined }) {
  const values = edit?.values ?? { name: project.name, description: project.description ?? "" };
  return (
    <>
      <details open={edit !== undefined} class="popover">
        <summary>Edit project</summary>
        <form
          method="post"
          action={`/projects/${project.id}`}
          hx-post={`/projects/${project.id}`}
          hx-target="#project-header"
          hx-swap="outerHTML"
        >
          <FormError message={edit?.error} />
          <label>
            Name
            <input
              type="text"
              name="name"
              maxlength={LIMITS.projectNameMax}
              value={values.name ?? ""}
            />
          </label>
          <label>
            Description
            <textarea name="description" maxlength={LIMITS.projectDescriptionMax} rows={4}>
              {values.description ?? ""}
            </textarea>
          </label>
          <button type="submit">Save</button>
        </form>
      </details>
      <button
        type="button"
        class="danger"
        hx-post={`/projects/${project.id}/delete`}
        hx-confirm={`Delete the project “${project.name}” and all of its todos, notes, files, links and Slack threads?`}
      >
        Delete
      </button>
    </>
  );
}

/**
 * The full project page: header, then todos beside Slack threads, notes, files and links (stacked
 * on narrow screens). The Unassigned inbox shows its todos and its Slack threads. Every project
 * page syncs its todos' Linear issues in the background when it loads.
 */
export function ProjectPage({
  project,
  projects,
  todos,
  sections,
  linear,
}: {
  project: Project;
  /** Every project (inbox first), for the sidebar and the todos' "Project" select. */
  projects: ProjectSummary[];
  todos: Todo[];
  /** For the inbox only `slack` is shown: it has no notes, files or links. */
  sections: ProjectSections;
  linear: LinearPanel;
}) {
  const todoSection = <TodoSection projectId={project.id} todos={todos} projects={projects} />;
  return (
    <Layout title={project.name} nav={{ projects, active: project.id }}>
      <ProjectHeader project={project} linear={linear} />
      {project.isInbox ? (
        <div class="inbox">
          {todoSection}
          {sections.slack ?? <ProjectSection id="slack" title="Slack" />}
        </div>
      ) : (
        <div class="project-grid">
          <div class="col-main">{todoSection}</div>
          <div class="col-side">
            {sections.slack ?? <ProjectSection id="slack" title="Slack" />}
            {sections.notes ?? <ProjectSection id="notes" title="Notes" />}
            {sections.files ?? <ProjectSection id="files" title="Files" />}
            {sections.links ?? <ProjectSection id="links" title="Links" />}
          </div>
        </div>
      )}
      <LinearAutoSync scope={syncScope(project)} panel={linear} />
    </Layout>
  );
}
