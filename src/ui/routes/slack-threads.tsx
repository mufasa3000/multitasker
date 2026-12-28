import type { Context, Hono } from "hono";
import type { AppServices } from "../../services/types.ts";
import { readForm } from "../form.ts";
import { isHtmxRequest } from "../render.ts";
import { dashboardHref } from "../views/dashboard.tsx";
import { SlackSection } from "../views/slack-threads.tsx";
import type { TodoView } from "../views/todos.tsx";
import { dashboardModel, dashboardResponse, todoViewFrom } from "./dashboard.tsx";

/** A project's Slack section, done threads included. */
export function slackSection(services: AppServices, projectId: string) {
  return (
    <SlackSection
      threads={services.slackThreads.list({ projectIds: [projectId], includeDone: true })}
      projects={services.projects.list()}
    />
  );
}

/**
 * Marking a Slack thread handled and filing it under a project. Threads are recorded over MCP by
 * Claude, which reads Slack; nothing here talks to Slack.
 */
export function registerSlackThreadRoutes(app: Hono, services: AppServices): void {
  /**
   * After a change: htmx gets what the control lives in (the dashboard for the same filter, or
   * the Slack section of the project page it was on); a plain form goes back to that page.
   */
  const respond = (c: Context, view: TodoView, projectId: string) => {
    if (view.kind === "dashboard") {
      if (!isHtmxRequest(c)) {
        return c.redirect(dashboardHref(dashboardModel(services, view.projectIds).selected), 303);
      }
      return dashboardResponse(c, services, view.projectIds);
    }
    if (!isHtmxRequest(c)) return c.redirect(`/projects/${projectId}`, 303);
    return c.html(slackSection(services, projectId));
  };

  app.post("/slack-threads/:id/done", async (c) => {
    const form = await readForm(c);
    const thread = services.slackThreads.setDone(c.req.param("id"), form.done === "true");
    return respond(c, todoViewFrom(form), thread.projectId);
  });

  app.post("/slack-threads/:id/project", async (c) => {
    const id = c.req.param("id");
    const form = await readForm(c);
    const { projectId } = services.slackThreads.get(id);
    services.slackThreads.move(id, form.project_id ?? "");
    return respond(c, todoViewFrom(form), projectId);
  });
}
