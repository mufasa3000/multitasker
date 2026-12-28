import type { Hono } from "hono";
import type { AppServices } from "../../services/types.ts";
import { isHtmxRequest } from "../render.ts";
import { SnapshotPage, SnapshotsPage } from "../views/snapshots.tsx";

/** Snapshot list, snapshot page and delete. Snapshots are saved over MCP, not in the web app. */
export function registerSnapshotRoutes(app: Hono, services: AppServices): void {
  app.get("/snapshots", (c) =>
    c.html(
      <SnapshotsPage snapshots={services.snapshots.list()} projects={services.projects.list()} />,
    ),
  );

  app.get("/snapshots/:id", (c) =>
    c.html(
      <SnapshotPage
        snapshot={services.snapshots.get(c.req.param("id"))}
        projects={services.projects.list()}
      />,
    ),
  );

  app.post("/snapshots/:id/delete", (c) => {
    services.snapshots.remove(c.req.param("id"));
    if (!isHtmxRequest(c)) return c.redirect("/snapshots", 303);
    c.header("HX-Redirect", "/snapshots");
    return c.body(null, 200);
  });
}
