import type { Context, Hono } from "hono";
import { DomainError } from "../../domain/errors.ts";
import type { ProjectSummary } from "../../domain/types.ts";
import type { AppServices } from "../../services/types.ts";
import { readForm, toFormFailure } from "../form.ts";
import { DASHBOARD, SidebarNav } from "../layout.tsx";
import { isHtmxRequest } from "../render.ts";
import {
  Dashboard,
  DashboardPage,
  dashboardHref,
  type DashboardAdd,
  type DashboardModel,
} from "../views/dashboard.tsx";
import type { LinearPanel } from "../views/linear.tsx";
import { PROJECT_VIEW, type TodoView } from "../views/todos.tsx";

/** The requested IDs that name existing projects, in project-list order; unknown IDs are dropped (AC-14.4). */
function knownProjectIds(
  requested: readonly string[],
  projects: readonly ProjectSummary[],
): string[] {
  const wanted = new Set(requested);
  return projects.filter((project) => wanted.has(project.id)).map((project) => project.id);
}

/** The comma-separated `projects` form field the dashboard sends with every action. */
const splitIds = (value: string | undefined): string[] =>
  (value ?? "").split(",").filter((id) => id !== "");

/** Whether Linear is configured and how the last import went; reads only the database. */
export function linearPanel(services: AppServices): LinearPanel {
  return { isConfigured: services.linearSync.configured(), status: services.linearSync.status() };
}

/** Projects, filter, todos, the Slack threads that need the owner and the Linear fetch state. */
export function dashboardModel(
  services: AppServices,
  requestedProjectIds: readonly string[],
): DashboardModel {
  const projects = services.projects.list();
  const selected = knownProjectIds(requestedProjectIds, projects);
  return {
    projects,
    selected,
    todos: services.todos.listAcross({ projectIds: selected }),
    slack: {
      threads: services.slackThreads.list({ projectIds: selected }),
      lastCheckAt: services.slackThreads.lastCheckAt(),
    },
    linear: linearPanel(services),
  };
}

/**
 * Where a todo action came from: the dashboard (form fields `view=dashboard` and `projects`, sent
 * by its controls' `hx-vals`) or a project page.
 */
export function todoViewFrom(form: Record<string, string>): TodoView {
  if (form.view !== "dashboard") return PROJECT_VIEW;
  return { kind: "dashboard", projectIds: splitIds(form.projects) };
}

/** The dashboard fragment followed by the sidebar, swapped out of band so its counts update. */
export function dashboardResponse(
  c: Context,
  services: AppServices,
  projectIds: readonly string[],
  options: { add?: DashboardAdd; error?: string; status?: 200 | 409 | 422 | 502 } = {},
) {
  const model = dashboardModel(services, projectIds);
  return c.html(
    <>
      <Dashboard model={model} add={options.add} error={options.error} />
      <SidebarNav projects={model.projects} active={DASHBOARD} oob />
    </>,
    options.status ?? 200,
  );
}

const chooseProject = () =>
  new DomainError("validation", "Choose a project for the todo", "project_id");

/** The dashboard (Stories 13-14) and adding a todo from it. */
export function registerDashboardRoutes(app: Hono, services: AppServices): void {
  app.get("/", (c) =>
    c.html(<DashboardPage model={dashboardModel(services, c.req.queries("project") ?? [])} />),
  );

  app.post("/todos", async (c) => {
    const form = await readForm(c);
    const requested = splitIds(form.projects);
    const projectId = form.project_id ?? "";
    try {
      if (!services.projects.list().some((project) => project.id === projectId)) {
        throw chooseProject();
      }
      services.todos.create(projectId, {
        title: form.title,
        details: form.details,
        priority: form.priority,
      });
    } catch (error) {
      const failure = toFormFailure(error);
      const add = { values: form, error: failure.message };
      if (isHtmxRequest(c)) {
        return dashboardResponse(c, services, requested, { add, status: failure.status });
      }
      return c.html(
        <DashboardPage model={dashboardModel(services, requested)} add={add} />,
        failure.status,
      );
    }
    if (!isHtmxRequest(c)) {
      return c.redirect(dashboardHref(dashboardModel(services, requested).selected), 303);
    }
    return dashboardResponse(c, services, requested, {
      add: { values: { project_id: projectId }, focus: true },
    });
  });
}
