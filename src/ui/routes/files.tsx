import type { Context, Hono } from "hono";
import type { Config } from "../../config/config.ts";
import type { Clock } from "../../domain/clock.ts";
import { DomainError } from "../../domain/errors.ts";
import type { AppServices } from "../../services/types.ts";
import { readForm, toFormFailure, type FormFailure, type FormState } from "../form.ts";
import { Layout } from "../layout.tsx";
import { isHtmxRequest } from "../render.ts";
import { FileItem, FilesSection } from "../views/files.tsx";
import { FormError } from "../views/form-error.tsx";
import { ProjectPage } from "../views/project-page.tsx";
import { linearPanel } from "./dashboard.tsx";
import { projectSections } from "./projects.tsx";

/** `Content-Disposition` for a download under its original name (RFC 6266 / RFC 5987 `filename*`). */
export function attachmentDisposition(filename: string): string {
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename*=UTF-8''${encoded}`;
}

/** Upload failures shown in the form: the usual form failures and over the limit (413). */
function uploadFailure(error: unknown): { status: FormFailure["status"] | 413; message: string } {
  if (error instanceof DomainError && error.code === "too_large") {
    return { status: 413, message: error.message };
  }
  return toFormFailure(error);
}

/** The page shown when a file's stored copy is gone; the item stays so the owner can delete it. */
function FileMissingPage({ message, projectId }: { message: string; projectId: string }) {
  return (
    <Layout title="File missing">
      <FormError message={message} />
      <p>
        <a href={`/projects/${projectId}`}>← Back to project</a>
      </p>
    </Layout>
  );
}

/** File upload, download, description edit and delete (contracts/api.md, Story 7). */
export function registerFileRoutes(
  app: Hono,
  services: AppServices,
  _config: Config,
  clock: Clock,
): void {
  const section = (projectId: string, upload?: FormState) => (
    <FilesSection projectId={projectId} files={services.files.list(projectId)} upload={upload} />
  );

  /** htmx gets the files section; a plain form goes back to the project page. */
  const sectionOrRedirect = (c: Context, projectId: string) => {
    if (!isHtmxRequest(c)) return c.redirect(`/projects/${projectId}`, 303);
    return c.html(section(projectId));
  };

  app.post("/projects/:id/files", async (c) => {
    const projectId = c.req.param("id");
    const body = await c.req.parseBody();
    const { file } = body;
    const description = typeof body.description === "string" ? body.description : "";
    try {
      // A form submitted without a file part uploads nothing, i.e. an empty file.
      await services.files.upload(projectId, {
        originalName: file instanceof File ? file.name : "",
        mediaType: file instanceof File ? file.type : "",
        bytes: file instanceof File ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(),
        description,
      });
    } catch (error) {
      const failure = uploadFailure(error);
      const upload = { values: { description }, error: failure.message };
      if (isHtmxRequest(c)) return c.html(section(projectId, upload), failure.status);
      return c.html(
        <ProjectPage
          project={services.projects.get(projectId)}
          projects={services.projects.list()}
          todos={services.todos.list(projectId)}
          sections={{
            ...projectSections(services, projectId, clock),
            files: section(projectId, upload),
          }}
          linear={linearPanel(services)}
        />,
        failure.status,
      );
    }
    return sectionOrRedirect(c, projectId);
  });

  app.get("/files/:id/download", async (c) => {
    const id = c.req.param("id");
    try {
      const { file, bytes } = await services.files.read(id);
      return c.body(new Uint8Array(bytes), 200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": attachmentDisposition(file.originalName),
        "X-Content-Type-Options": "nosniff",
      });
    } catch (error) {
      if (!(error instanceof DomainError && error.code === "storage_missing")) throw error;
      const { projectId } = services.files.get(id);
      return c.html(<FileMissingPage message={error.message} projectId={projectId} />, 404);
    }
  });

  app.post("/files/:id", async (c) => {
    const id = c.req.param("id");
    const form = await readForm(c);
    try {
      const file = services.files.updateDescription(id, form.description);
      if (!isHtmxRequest(c)) return c.redirect(`/projects/${file.projectId}`, 303);
      return await c.html(<FileItem file={file} />);
    } catch (error) {
      if (!isHtmxRequest(c)) throw error;
      const failure = toFormFailure(error);
      return c.html(
        <FileItem file={services.files.get(id)} edit={{ values: form, error: failure.message }} />,
        failure.status,
      );
    }
  });

  app.post("/files/:id/delete", async (c) => {
    const id = c.req.param("id");
    const { projectId } = services.files.get(id);
    await services.files.remove(id);
    return sectionOrRedirect(c, projectId);
  });
}
