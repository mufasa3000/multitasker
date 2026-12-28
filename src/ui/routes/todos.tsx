import type { Context, Hono } from "hono";
import type { Todo } from "../../domain/types.ts";
import type { AppServices } from "../../services/types.ts";
import { readForm, toFormFailure, type FormFailure } from "../form.ts";
import { SidebarNav } from "../layout.tsx";
import { isHtmxRequest } from "../render.ts";
import { dashboardHref } from "../views/dashboard.tsx";
import { TodoItem, TodoList, TodoSection, listSelector, type TodoView } from "../views/todos.tsx";
import { dashboardModel, dashboardResponse, todoViewFrom } from "./dashboard.tsx";

const todoInput = (form: Record<string, string>) => ({
  title: form.title,
  details: form.details,
  priority: form.priority,
});

/**
 * Apply a submitted edit form, in order: title and details; the project, if another was chosen;
 * then the Linear issue: a URL attaches it (replacing any other; the same issue is a no-op), an
 * empty field detaches it. A form without the issue field leaves the issue alone.
 */
async function saveEdit(services: AppServices, todo: Todo, form: Record<string, string>) {
  services.todos.update(todo.id, { title: form.title, details: form.details });
  const projectId = form.project_id;
  if (projectId !== undefined && projectId !== todo.projectId) {
    services.todos.move(todo.id, projectId);
  }
  const url = form.linear_url;
  if (url === undefined) return;
  if (url.trim() !== "") await services.todos.attachIssue(todo.id, url);
  else if (todo.linearIssue !== null) services.todos.detachIssue(todo.id);
}

/** Todo add, edit, toggle, priority and delete (contracts/api.md, Stories 2, 12, 13; 003). */
export function registerTodoRoutes(app: Hono, services: AppServices): void {
  /**
   * After a change to a todo: htmx gets the re-ordered list it came from (the project's todo list
   * or the dashboard) plus the sidebar out of band; a plain form goes back to that page.
   */
  const respond = (c: Context, view: TodoView, projectId: string, failure?: FormFailure) => {
    if (!isHtmxRequest(c)) {
      if (view.kind === "dashboard") {
        return c.redirect(dashboardHref(dashboardModel(services, view.projectIds).selected), 303);
      }
      return c.redirect(`/projects/${projectId}`, 303);
    }
    if (view.kind === "dashboard") {
      return dashboardResponse(c, services, view.projectIds, {
        error: failure?.message,
        status: failure?.status,
      });
    }
    const projects = services.projects.list();
    return c.html(
      <>
        <TodoList
          todos={services.todos.list(projectId)}
          projects={projects}
          error={failure?.message}
        />
        <SidebarNav projects={projects} active={projectId} oob />
      </>,
      failure?.status ?? 200,
    );
  };

  app.post("/projects/:id/todos", async (c) => {
    const projectId = c.req.param("id");
    const form = await readForm(c);
    try {
      services.todos.create(projectId, todoInput(form));
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      const failure = toFormFailure(error);
      return c.html(
        <TodoSection
          projectId={projectId}
          todos={services.todos.list(projectId)}
          projects={services.projects.list()}
          add={{ values: form, error: failure.message }}
        />,
        failure.status,
      );
    }
    if (!isHtmxRequest(c)) return c.redirect(`/projects/${projectId}`, 303);
    const projects = services.projects.list();
    return c.html(
      <>
        <TodoSection
          projectId={projectId}
          todos={services.todos.list(projectId)}
          projects={projects}
          focus
        />
        <SidebarNav projects={projects} active={projectId} oob />
      </>,
    );
  });

  /**
   * The edit form targets its own row, so a rejected save (422/409/502) re-renders just the row
   * with the form open. A saved edit may have moved the todo or ticked it (an attached issue that
   * is done in Linear), so the response is retargeted to the whole list it came from. `then` runs
   * after a successful save, e.g. creating the todo's Linear issue.
   */
  const saveAndRespond = async (c: Context, then?: (id: string) => Promise<unknown>) => {
    const id = c.req.param("id") ?? "";
    const form = await readForm(c);
    const view = todoViewFrom(form);
    const before = services.todos.get(id);
    try {
      await saveEdit(services, before, form);
      await then?.(id);
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      const failure = toFormFailure(error);
      const todo = services.todos.get(id);
      return c.html(
        <TodoItem
          todo={todo}
          projects={services.projects.list()}
          view={view}
          projectName={
            view.kind === "dashboard" ? services.projects.get(todo.projectId).name : undefined
          }
          edit={{ values: form, error: failure.message }}
        />,
        failure.status,
      );
    }
    if (isHtmxRequest(c)) {
      c.header("HX-Retarget", listSelector(view));
      c.header("HX-Reswap", "outerHTML");
    }
    return respond(c, view, before.projectId);
  };

  app.post("/todos/:id", (c) => saveAndRespond(c));

  /**
   * "Create Linear issue" in the edit form: save the form as "Save" does, then create the todo's
   * issue in Linear and attach it. The only route that changes anything in Linear.
   */
  app.post("/todos/:id/create-linear-issue", (c) =>
    saveAndRespond(c, (id) => services.linearCreate.createIssue(id)),
  );

  app.post("/todos/:id/toggle", async (c) => {
    const view = todoViewFrom(await readForm(c));
    const todo = services.todos.toggle(c.req.param("id"));
    return respond(c, view, todo.projectId);
  });

  app.post("/todos/:id/priority", async (c) => {
    const id = c.req.param("id");
    const form = await readForm(c);
    const view = todoViewFrom(form);
    const { projectId } = services.todos.get(id);
    try {
      services.todos.update(id, { priority: form.priority });
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      return respond(c, view, projectId, toFormFailure(error));
    }
    return respond(c, view, projectId);
  });

  app.post("/todos/:id/delete", async (c) => {
    const id = c.req.param("id");
    const view = todoViewFrom(await readForm(c));
    const { projectId } = services.todos.get(id);
    services.todos.remove(id);
    return respond(c, view, projectId);
  });
}
