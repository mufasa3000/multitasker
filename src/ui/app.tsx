import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Config } from "../config/config.ts";
import { systemClock, type Clock } from "../domain/clock.ts";
import { DomainError, type DomainErrorCode } from "../domain/errors.ts";
import type { AppServices } from "../services/types.ts";
import { Layout } from "./layout.tsx";
import { LIVE_UPDATES_SCRIPT } from "./live-updates-script.ts";
import { isHtmxRequest } from "./render.ts";
import { registerAppIconRoutes } from "./routes/app-icons.ts";
import { registerChangeRoutes } from "./routes/changes.ts";
import { registerDashboardRoutes } from "./routes/dashboard.tsx";
import { registerFileRoutes } from "./routes/files.tsx";
import { registerLinearRoutes } from "./routes/linear.tsx";
import { registerLinkRoutes } from "./routes/links.tsx";
import { registerNoteRoutes } from "./routes/notes.tsx";
import { registerProjectRoutes } from "./routes/projects.tsx";
import { registerSettingsRoutes } from "./routes/settings.tsx";
import { registerSlackThreadRoutes } from "./routes/slack-threads.tsx";
import { registerSnapshotRoutes } from "./routes/snapshots.tsx";
import { registerTodoRoutes } from "./routes/todos.tsx";
import { sentenceCase } from "./views/form-error.tsx";
import { requestBodyLimit } from "./server.ts";
import { securityHeaders, securityMiddleware } from "./security.ts";
import { APP_SCRIPT } from "./static-script.ts";

type RouteModule = (app: Hono, services: AppServices, config: Config, clock: Clock) => void;

/** Route modules, registered in order. Phase 2+ units add one import and one entry each. */
const ROUTE_MODULES: RouteModule[] = [
  registerDashboardRoutes,
  registerProjectRoutes,
  registerTodoRoutes,
  registerNoteRoutes,
  registerFileRoutes,
  registerLinkRoutes,
  registerLinearRoutes,
  registerSnapshotRoutes,
  registerSlackThreadRoutes,
  registerSettingsRoutes,
  registerChangeRoutes,
  registerAppIconRoutes,
];

const STATUS_BY_CODE: Record<DomainErrorCode, ContentfulStatusCode> = {
  validation: 422,
  not_found: 404,
  conflict: 409,
  too_large: 413,
  storage_missing: 404,
  unavailable: 502,
};

const BYTES_PER_MB = 1024 * 1024;

const HTMX_PATH = fileURLToPath(import.meta.resolve("htmx.org/dist/htmx.min.js"));

function ErrorMessage({ message }: { message: string }) {
  return <p class="error">{sentenceCase(message)}</p>;
}

function errorResponse(c: Context, status: ContentfulStatusCode, message: string) {
  if (isHtmxRequest(c)) return c.html(<ErrorMessage message={message} />, status);
  return c.html(
    <Layout title={String(status)}>
      <ErrorMessage message={message} />
      <p>
        <a href="/">Back to the dashboard</a>
      </p>
    </Layout>,
    status,
  );
}

/** The web app. `clock` supplies "today" for form defaults (the transcript meeting date). */
export function createApp(services: AppServices, config: Config, clock: Clock = systemClock): Hono {
  const app = new Hono();

  app.use("*", securityHeaders);
  app.use("*", securityMiddleware(config.port));
  app.use(
    "*",
    bodyLimit({
      maxSize: requestBodyLimit(config),
      onError: (c) =>
        errorResponse(
          c,
          413,
          `Upload is too large (limit is ${String(config.uploadLimitBytes / BYTES_PER_MB)} MB)`,
        ),
    }),
  );

  app.get("/static/htmx.min.js", async (c) => {
    const script = await readFile(HTMX_PATH);
    return c.body(script, 200, { "Content-Type": "text/javascript; charset=utf-8" });
  });

  app.get("/static/app.js", (c) =>
    c.body(APP_SCRIPT, 200, { "Content-Type": "text/javascript; charset=utf-8" }),
  );

  app.get("/static/live-updates.js", (c) =>
    c.body(LIVE_UPDATES_SCRIPT, 200, { "Content-Type": "text/javascript; charset=utf-8" }),
  );

  for (const register of ROUTE_MODULES) register(app, services, config, clock);

  app.notFound((c) => errorResponse(c, 404, "Not found"));
  app.onError((error, c) => {
    if (error instanceof DomainError) {
      return errorResponse(c, STATUS_BY_CODE[error.code], error.message);
    }
    console.error(error);
    return errorResponse(c, 500, "Something went wrong");
  });

  return app;
}
