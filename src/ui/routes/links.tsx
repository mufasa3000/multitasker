import type { Context, Hono } from "hono";
import type { AppServices } from "../../services/types.ts";
import { readForm, toFormFailure, type FormState } from "../form.ts";
import { isHtmxRequest } from "../render.ts";
import { LinkItem, LinksSection } from "../views/links.tsx";

const linkInput = (form: Record<string, string>) => ({
  url: form.url,
  title: form.title,
  description: form.description,
});

/** Link add, edit and delete (contracts/api.md, Story 8). */
export function registerLinkRoutes(app: Hono, services: AppServices): void {
  const section = (projectId: string, add?: FormState) => (
    <LinksSection projectId={projectId} links={services.links.list(projectId)} add={add} />
  );

  /** htmx gets the links section; a plain form goes back to the project page. */
  const sectionOrRedirect = (c: Context, projectId: string) => {
    if (!isHtmxRequest(c)) return c.redirect(`/projects/${projectId}`, 303);
    return c.html(section(projectId));
  };

  app.post("/projects/:id/links", async (c) => {
    const projectId = c.req.param("id");
    const form = await readForm(c);
    try {
      services.links.create(projectId, linkInput(form));
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      const failure = toFormFailure(error);
      return c.html(section(projectId, { values: form, error: failure.message }), failure.status);
    }
    return sectionOrRedirect(c, projectId);
  });

  app.post("/links/:id", async (c) => {
    const id = c.req.param("id");
    const form = await readForm(c);
    try {
      const link = services.links.update(id, linkInput(form));
      if (!isHtmxRequest(c)) return c.redirect(`/projects/${link.projectId}`, 303);
      return await c.html(<LinkItem link={link} />);
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      const failure = toFormFailure(error);
      return c.html(
        <LinkItem link={services.links.get(id)} edit={{ values: form, error: failure.message }} />,
        failure.status,
      );
    }
  });

  app.post("/links/:id/delete", (c) => {
    const id = c.req.param("id");
    const { projectId } = services.links.get(id);
    services.links.remove(id);
    return sectionOrRedirect(c, projectId);
  });
}
