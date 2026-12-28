import type { Hono } from "hono";
import type { Config } from "../../config/config.ts";
import type { Clock } from "../../domain/clock.ts";
import type { AppServices } from "../../services/types.ts";
import { readForm, toFormFailure, type FormState } from "../form.ts";
import { isHtmxRequest } from "../render.ts";
import { NotePage, NotesSection, localDate } from "../views/notes.tsx";

/**
 * The web form always submits the whole note. The meeting date only applies to transcripts: for
 * kind "note" it is ignored (the field is always rendered), and a missing date means cleared.
 */
const noteInput = (form: Record<string, string>) => ({
  kind: form.kind,
  title: form.title,
  body: form.body,
  meetingDate: form.kind === "transcript" ? (form.meeting_date ?? "") : undefined,
});

/** Note page, add, edit and delete (contracts/api.md, Story 6). */
export function registerNoteRoutes(
  app: Hono,
  services: AppServices,
  _config: Config,
  clock: Clock,
): void {
  const section = (projectId: string, add?: FormState) => (
    <NotesSection
      projectId={projectId}
      notes={services.notes.list(projectId)}
      today={localDate(clock)}
      add={add}
    />
  );

  app.get("/notes/:id", (c) =>
    c.html(
      <NotePage note={services.notes.get(c.req.param("id"))} projects={services.projects.list()} />,
    ),
  );

  app.post("/projects/:id/notes", async (c) => {
    const projectId = c.req.param("id");
    const form = await readForm(c);
    try {
      services.notes.create(projectId, noteInput(form));
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      const failure = toFormFailure(error);
      return c.html(section(projectId, { values: form, error: failure.message }), failure.status);
    }
    if (!isHtmxRequest(c)) return c.redirect(`/projects/${projectId}`, 303);
    return c.html(section(projectId));
  });

  app.post("/notes/:id", async (c) => {
    const id = c.req.param("id");
    const form = await readForm(c);
    try {
      services.notes.update(id, noteInput(form));
    } catch (error) {
      const failure = toFormFailure(error);
      return c.html(
        <NotePage
          note={services.notes.get(id)}
          projects={services.projects.list()}
          edit={{ values: form, error: failure.message }}
        />,
        failure.status,
      );
    }
    return c.redirect(`/notes/${id}`, 303);
  });

  app.post("/notes/:id/delete", async (c) => {
    const id = c.req.param("id");
    const form = await readForm(c);
    const { projectId } = services.notes.get(id);
    services.notes.remove(id);
    if (!isHtmxRequest(c)) return c.redirect(`/projects/${projectId}`, 303);
    if (form.return_to === "project") {
      c.header("HX-Redirect", `/projects/${projectId}`);
      return c.body(null, 200);
    }
    return c.html(section(projectId));
  });
}
