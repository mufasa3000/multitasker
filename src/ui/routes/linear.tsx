import type { Hono } from "hono";
import type { AppServices, LinearSyncResult } from "../../services/types.ts";
import { readForm } from "../form.ts";
import { SidebarNav } from "../layout.tsx";
import { isHtmxRequest } from "../render.ts";
import { dashboardHref } from "../views/dashboard.tsx";
import { LinearFetch } from "../views/linear.tsx";
import { TodoList } from "../views/todos.tsx";
import { dashboardModel, dashboardResponse, linearPanel, todoViewFrom } from "./dashboard.tsx";

/** Whether a sync changed anything a page shows: new todos, refreshed issues or ticked todos. */
const hasChanges = (result: LinearSyncResult): boolean =>
  result.imported + result.refreshed + result.completed > 0;

/**
 * `POST /linear/sync` (feature 003): the dashboard and every project page send one on load, and
 * "Fetch my Linear issues" sends a forced one (`force=1`). It syncs the issues of the todos the
 * page shows (form fields `view=dashboard` + `projects`, or `project_id`, as todo actions carry
 * them) and, when something changed or it was forced, returns that page's todo area: the
 * dashboard, or the project's todo list (plus, on the inbox, the fetch status out of band).
 * Otherwise `204`, which htmx doesn't swap. Linear failures never fail the request.
 */
export function registerLinearRoutes(app: Hono, services: AppServices): void {
  app.post("/linear/sync", async (c) => {
    const form = await readForm(c);
    const force = form.force === "1";
    const view = todoViewFrom(form);

    if (view.kind === "dashboard") {
      const model = dashboardModel(services, view.projectIds);
      const result = await services.linearSync.sync({
        force,
        todoIds: model.todos.map((todo) => todo.id),
      });
      if (!isHtmxRequest(c)) return c.redirect(dashboardHref(model.selected), 303);
      if (!force && !hasChanges(result)) return c.body(null, 204);
      return dashboardResponse(c, services, model.selected);
    }

    const project = services.projects.get(form.project_id ?? "");
    const result = await services.linearSync.sync({
      force,
      todoIds: services.todos.list(project.id).map((todo) => todo.id),
    });
    if (!isHtmxRequest(c)) return c.redirect(`/projects/${project.id}`, 303);
    if (!force && !hasChanges(result)) return c.body(null, 204);
    const projects = services.projects.list();
    return c.html(
      <>
        <TodoList todos={services.todos.list(project.id)} projects={projects} />
        <SidebarNav projects={projects} active={project.id} oob />
        {project.isInbox ? (
          <LinearFetch
            scope={{ kind: "project", projectId: project.id }}
            panel={linearPanel(services)}
            oob
          />
        ) : null}
      </>,
    );
  });
}
