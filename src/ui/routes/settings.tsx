import type { Context, Hono } from "hono";
import type { AppServices } from "../../services/types.ts";
import { readForm, toFormFailure } from "../form.ts";
import { isHtmxRequest } from "../render.ts";
import { SettingsPage, type SettingsErrors, type SettingsModel } from "../views/settings.tsx";

/** Everything the page shows; with a key, it lists the user's teams from Linear. */
async function settingsModel(services: AppServices): Promise<SettingsModel> {
  const isConfigured = services.linearKey.source() !== "none";
  return {
    projects: services.projects.list(),
    linear: { source: services.linearKey.source(), status: services.linearSync.status() },
    newIssues: isConfigured
      ? { team: services.linearCreate.team(), teams: await services.linearCreate.listTeams() }
      : null,
  };
}

/** Back to the settings page: a redirect, or `HX-Redirect` for htmx requests. */
function backToSettings(c: Context) {
  if (!isHtmxRequest(c)) return c.redirect("/settings", 303);
  c.header("HX-Redirect", "/settings");
  return c.body(null, 200);
}

/**
 * `/settings`: the Linear API key and the team new issues go to. Saving a key fetches from Linear
 * right away, so the page shows whether Linear accepted it. A rejected submission re-renders the
 * page with its message, never with the submitted key.
 */
export function registerSettingsRoutes(app: Hono, services: AppServices): void {
  /** Run `change`; on a form failure, re-render the page with the message next to `form`. */
  const submit = async (c: Context, form: keyof SettingsErrors, change: () => Promise<unknown>) => {
    try {
      await change();
    } catch (error) {
      const failure = toFormFailure(error);
      const errors: SettingsErrors = { [form]: failure.message };
      return c.html(
        <SettingsPage model={await settingsModel(services)} errors={errors} />,
        failure.status,
      );
    }
    return backToSettings(c);
  };

  app.get("/settings", async (c) => c.html(<SettingsPage model={await settingsModel(services)} />));

  app.post("/settings/linear-key", async (c) => {
    const { api_key: apiKey } = await readForm(c);
    return submit(c, "key", async () => {
      await services.linearKey.save(apiKey);
      await services.linearSync.sync({ force: true });
    });
  });

  app.post("/settings/linear-key/delete", (c) =>
    submit(c, "key", () => services.linearKey.remove()),
  );

  app.post("/settings/linear-team", async (c) => {
    const { team_id: teamId } = await readForm(c);
    return submit(c, "team", () => services.linearCreate.chooseTeam(teamId));
  });
}
