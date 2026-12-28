import type { Hono } from "hono";
import type { AppServices } from "../../services/types.ts";

/**
 * `GET /changes`: the data version every open page polls (`LIVE_UPDATES_SCRIPT`). It changes when
 * another process, such as an MCP session, commits; the page then shows its "out of date" banner.
 */
export function registerChangeRoutes(app: Hono, services: AppServices): void {
  app.get("/changes", (c) => c.json({ version: services.changes.version() }));
}
