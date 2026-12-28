import type { Hono } from "hono";
import type { Config } from "../../config/config.ts";
import type { Clock } from "../../domain/clock.ts";
import type { AppServices } from "../../services/types.ts";
import { readForm, toFormFailure } from "../form.ts";
import { isHtmxRequest } from "../render.ts";
import { FilesSection } from "../views/files.tsx";
import { LinksSection } from "../views/links.tsx";
import { NotesSection, localDate } from "../views/notes.tsx";
import { SidebarNav } from "../layout.tsx";
import { DashboardPage } from "../views/dashboard.tsx";
import { ProjectHeader, ProjectPage, type ProjectSections } from "../views/project-page.tsx";
import { dashboardModel, linearPanel } from "./dashboard.tsx";
import { slackSection } from "./slack-threads.tsx";

/** Renders some of a project's page sections (e.g. `{ notes: <NotesSection … /> }`). */
export type SectionRenderer = (
  services: AppServices,
  projectId: string,
  clock: Clock,
) => ProjectSections;

/** Project-page section renderers. Phase 3 units add one entry each. */
const SECTION_RENDERERS: SectionRenderer[] = [
  (services, projectId) => ({ slack: slackSection(services, projectId) }),
  (services, projectId, clock) => ({
    notes: (
      <NotesSection
        projectId={projectId}
        notes={services.notes.list(projectId)}
        today={localDate(clock)}
      />
    ),
  }),
  (services, projectId) => ({
    files: <FilesSection projectId={projectId} files={services.files.list(projectId)} />,
  }),
  (services, projectId) => ({
    links: <LinksSection projectId={projectId} links={services.links.list(projectId)} />,
  }),
];

/** Every section of a project page, as rendered by `SECTION_RENDERERS`. */
export function projectSections(
  services: AppServices,
  projectId: string,
  clock: Clock,
): ProjectSections {
  const sections: ProjectSections = {};
  for (const render of SECTION_RENDERERS) {
    Object.assign(sections, render(services, projectId, clock));
  }
  return sections;
}

const projectInput = (form: Record<string, string>) => ({
  name: form.name,
  description: form.description,
});

/**
 * Project create, page, edit and delete (contracts/api.md, Story 1). The list is the sidebar. The
 * services refuse to edit or delete the Unassigned inbox; its page offers neither.
 */
export function registerProjectRoutes(
  app: Hono,
  services: AppServices,
  _config: Config,
  clock: Clock,
): void {
  app.post("/projects", async (c) => {
    const form = await readForm(c);
    try {
      const project = services.projects.create(projectInput(form));
      return c.redirect(`/projects/${project.id}`, 303);
    } catch (error) {
      const failure = toFormFailure(error);
      return c.html(
        <DashboardPage
          model={dashboardModel(services, [])}
          newProject={{ values: form, error: failure.message }}
        />,
        failure.status,
      );
    }
  });

  app.get("/projects/:id", (c) => {
    const id = c.req.param("id");
    const project = services.projects.get(id);
    return c.html(
      <ProjectPage
        project={project}
        projects={services.projects.list()}
        todos={services.todos.list(id)}
        sections={
          project.isInbox
            ? { slack: slackSection(services, id) }
            : projectSections(services, id, clock)
        }
        linear={linearPanel(services)}
      />,
    );
  });

  app.post("/projects/:id", async (c) => {
    const id = c.req.param("id");
    const form = await readForm(c);
    try {
      const project = services.projects.update(id, projectInput(form));
      if (!isHtmxRequest(c)) return c.redirect(`/projects/${id}`, 303);
      return await c.html(
        <>
          <ProjectHeader project={project} linear={linearPanel(services)} />
          <SidebarNav projects={services.projects.list()} active={id} oob />
        </>,
      );
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      const failure = toFormFailure(error);
      return c.html(
        <ProjectHeader
          project={services.projects.get(id)}
          linear={linearPanel(services)}
          edit={{ values: form, error: failure.message }}
        />,
        failure.status,
      );
    }
  });

  app.post("/projects/:id/delete", async (c) => {
    await services.projects.remove(c.req.param("id"));
    if (!isHtmxRequest(c)) return c.redirect("/", 303);
    c.header("HX-Redirect", "/");
    return c.body(null, 200);
  });
}
