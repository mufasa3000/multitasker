import { raw } from "hono/html";
import type { PropsWithChildren } from "hono/jsx";
import type { ProjectSummary } from "../domain/types.ts";
import { LIMITS } from "../domain/validation.ts";
import type { FormState } from "./form.ts";
import { STYLES } from "./styles.ts";
import { FormError } from "./views/form-error.tsx";
import { hueStyle } from "./views/project-colors.ts";

/**
 * htmx swaps only 2xx/3xx by default; validation (422), conflict (409) and Linear failure (502)
 * responses carry the re-rendered form with its message, so they are swapped too. Other errors
 * are not swapped.
 */
const HTMX_CONFIG = JSON.stringify({
  responseHandling: [
    { code: "204", swap: false },
    { code: "[23]..", swap: true },
    { code: "^(409|422|502)$", swap: true, error: true },
    { code: "[45]..", swap: false, error: true },
  ],
});

/** Marks the dashboard as the current page in the sidebar. */
export const DASHBOARD = "dashboard";

/** Marks the settings page as the current page in the sidebar. */
export const SETTINGS = "settings";

/** Marks the snapshots pages as the current page in the sidebar. */
export const SNAPSHOTS = "snapshots";

/** What the sidebar shows: every project, the current page and the new-project form state. */
export interface Nav {
  /** Every project, the Unassigned inbox included (it is pinned under Dashboard). */
  projects: ProjectSummary[];
  /** `DASHBOARD`, `SETTINGS`, `SNAPSHOTS`, the ID of the open project, or `null`. */
  active: string | null;
  /** A rejected new-project submission, shown in the (then open) sidebar form. */
  newProject?: FormState;
}

const openCount = (count: number) => (
  <span class="nav-count" title={`${String(count)} open`}>
    {count}
  </span>
);

const highCount = (count: number) =>
  count === 0 ? null : (
    <span class="nav-high" title={`${String(count)} high priority`}>
      {count}
    </span>
  );

/** `class` and `aria-current` of a sidebar link, marking the current page. */
const navLink = (isActive: boolean) => ({
  class: isActive ? "nav-item is-active" : "nav-item",
  "aria-current": isActive ? ("page" as const) : undefined,
});

/**
 * The sidebar's navigation: the dashboard with the total open count, the Unassigned inbox pinned
 * under it, then every other project (alphabetical); projects show their open count and open
 * high-priority count. With `oob` it is sent along with todo changes so htmx replaces the sidebar
 * out of band and the counts stay current.
 */
export function SidebarNav({
  projects,
  active,
  oob = false,
}: {
  projects: ProjectSummary[];
  active: string | null;
  oob?: boolean;
}) {
  const totalOpen = projects.reduce((sum, project) => sum + project.openTodoCount, 0);
  const inbox = projects.find((project) => project.isInbox);
  const others = projects.filter((project) => !project.isInbox);
  return (
    <nav
      id="sidebar-nav"
      class="sidebar-nav"
      aria-label="Main"
      hx-swap-oob={oob ? "true" : undefined}
    >
      <a href="/" {...navLink(active === DASHBOARD)}>
        <span class="nav-icon" aria-hidden="true"></span>
        <span class="nav-label">Dashboard</span>
        {openCount(totalOpen)}
      </a>
      {inbox === undefined ? null : (
        <a href={`/projects/${inbox.id}`} {...navLink(active === inbox.id)}>
          <span class="nav-icon nav-icon-inbox" aria-hidden="true"></span>
          <span class="nav-label">{inbox.name}</span>
          {highCount(inbox.highPriorityOpenCount)}
          {openCount(inbox.openTodoCount)}
        </a>
      )}
      <a href="/snapshots" {...navLink(active === SNAPSHOTS)}>
        <span class="nav-icon nav-icon-snapshot" aria-hidden="true"></span>
        <span class="nav-label">Snapshots</span>
      </a>
      <h2 class="nav-heading">Projects</h2>
      {others.length === 0 ? (
        <p class="nav-empty">No projects yet.</p>
      ) : (
        <ul id="project-list" class="nav-list">
          {others.map((project) => (
            <li>
              <a
                href={`/projects/${project.id}`}
                {...navLink(active === project.id)}
                style={hueStyle(project.id)}
              >
                <span class="dot" aria-hidden="true"></span>
                <span class="nav-name">{project.name}</span>
                {highCount(project.highPriorityOpenCount)}
                {openCount(project.openTodoCount)}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

/** The sidebar's new-project form; open when it carries an error or there are no projects yet. */
function NewProjectForm({ form, open }: { form: FormState | undefined; open: boolean }) {
  return (
    <details class="new-project" open={open}>
      <summary>+ New project</summary>
      <form method="post" action="/projects">
        <FormError message={form?.error} />
        <label>
          Name
          <input
            type="text"
            name="name"
            maxlength={LIMITS.projectNameMax}
            value={form?.values.name ?? ""}
          />
        </label>
        <label>
          Description
          <textarea name="description" maxlength={LIMITS.projectDescriptionMax} rows={3}>
            {form?.values.description ?? ""}
          </textarea>
        </label>
        <button type="submit">Create project</button>
      </form>
    </details>
  );
}

/** The page shell: document, scripts, styles, sidebar and main content. */
export function Layout({ title, nav, children }: PropsWithChildren<{ title: string; nav?: Nav }>) {
  const projects = nav?.projects ?? [];
  const hasProjects = projects.some((project) => !project.isInbox);
  const newProjectOpen = nav !== undefined && (nav.newProject !== undefined || !hasProjects);
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="color-scheme" content="light dark" />
          <title>{title} · Multitasker</title>
          <link rel="icon" type="image/png" href="/static/icons/favicon.png" />
          <link rel="apple-touch-icon" href="/static/icons/apple-touch-icon.png" />
          <link rel="manifest" href="/manifest.webmanifest" />
          {/* An installed app's title bar takes the page background. */}
          <meta name="theme-color" content="#f5f6f8" media="(prefers-color-scheme: light)" />
          <meta name="theme-color" content="#0e1013" media="(prefers-color-scheme: dark)" />
          <meta name="htmx-config" content={HTMX_CONFIG} />
          <style>{raw(STYLES)}</style>
          <script src="/static/htmx.min.js"></script>
          <script src="/static/app.js" defer></script>
          <script src="/static/live-updates.js" defer></script>
        </head>
        <body>
          <div class="app">
            <aside class="sidebar">
              <a class="brand" href="/">
                <span class="brand-mark" aria-hidden="true">
                  M
                </span>
                Multitasker
              </a>
              <SidebarNav projects={projects} active={nav?.active ?? null} />
              <NewProjectForm form={nav?.newProject} open={newProjectOpen} />
              <a href="/settings" {...navLink(nav?.active === SETTINGS)}>
                <span class="nav-label">Settings</span>
              </a>
            </aside>
            <main class="content">{children}</main>
          </div>
        </body>
      </html>
    </>
  );
}
