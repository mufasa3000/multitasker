import { describe, expect, test } from "bun:test";
import { fakeLinearReader, linearIssue, SAVED_LINEAR_KEY } from "../../../test/fake-linear.ts";
import { createWebHarness } from "../../../test/web-harness.ts";
import { LinearFetchError } from "../../sources/linear/types.ts";

const KEY = "lin_api_from_the_form";

const settingsPage = async (h: ReturnType<typeof createWebHarness>) =>
  (await h.get("/settings")).text();

describe("settings page: Linear API key", () => {
  test("without a key: says Linear is off and offers the key form", async () => {
    const h = createWebHarness();
    const html = await settingsPage(h);
    expect(html).toContain("No API key yet, so Linear is off.");
    expect(html).toMatch(/<form method="post" action="\/settings\/linear-key"/);
    expect(html).toMatch(/<input type="password" name="api_key"/);
    expect(html).toContain(">Save key</button>");
    expect(html).not.toContain("Remove key");
  });

  test("saving a key stores it, switches Linear on and fetches right away", async () => {
    const fake = fakeLinearReader({ mine: [linearIssue("ABC-1", { title: "Mine" })] });
    const h = createWebHarness({ linear: fake.reader });
    await h.post("/settings/linear-key/delete");
    expect(h.services.linearSync.configured()).toBe(false);

    const response = await h.post("/settings/linear-key", { api_key: `  ${KEY} ` });
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/settings");
    expect(h.linearKeys.key).toBe(KEY);
    expect(h.services.linearSync.configured()).toBe(true);
    expect(fake.calls).toEqual(["listMyOpenIssues"]);
    expect(h.services.todos.list(h.services.projects.inbox().id).map((t) => t.title)).toEqual([
      "Mine",
    ]);

    const html = await settingsPage(h);
    expect(html).toContain("A key is saved in your keychain.");
    expect(html).toContain("Last fetched");
    expect(html).toContain(">Replace key</button>");
    expect(html).not.toContain(KEY);
  });

  test("a key Linear rejects is saved and the page says why the fetch failed", async () => {
    const fake = fakeLinearReader({
      mine: new LinearFetchError("unauthorized", "Linear rejected the API key"),
    });
    const h = createWebHarness({ linear: fake.reader });
    await h.post("/settings/linear-key", { api_key: KEY });
    expect(await settingsPage(h)).toContain("Couldn&#39;t fetch — Linear rejected the API key");
  });

  test("an invalid key is rejected with 422 and never echoed back", async () => {
    const h = createWebHarness();
    for (const [submitted, message] of [
      ["   ", "API key is required"],
      ["lin_api secret_part", "API key must not contain spaces"],
    ] as const) {
      const response = await h.post("/settings/linear-key", { api_key: submitted });
      expect(response.status).toBe(422);
      const html = await response.text();
      expect(html).toContain(message);
      expect(html).not.toContain("secret_part");
    }
    expect(h.linearKeys.key).toBeNull();
  });

  test("removing the key switches Linear off (htmx gets HX-Redirect)", async () => {
    const h = createWebHarness({ linear: fakeLinearReader().reader });
    expect(await settingsPage(h)).not.toContain(SAVED_LINEAR_KEY);
    const response = await h.htmxPost("/settings/linear-key/delete");
    expect(response.headers.get("HX-Redirect")).toBe("/settings");
    expect(h.linearKeys.key).toBeNull();
    expect(h.services.linearSync.configured()).toBe(false);
    expect(await settingsPage(h)).toContain("No API key yet");
  });

  test("with LINEAR_API_KEY set: no form, and saving or removing is a conflict", async () => {
    const h = createWebHarness({ linear: fakeLinearReader().reader, linearEnvKey: "lin_api_env" });
    const html = await settingsPage(h);
    expect(html).toContain("Using the key in <code>LINEAR_API_KEY</code>");
    expect(html).not.toContain('name="api_key"');
    expect(html).not.toContain("lin_api_env");

    const save = await h.post("/settings/linear-key", { api_key: KEY });
    expect(save.status).toBe(409);
    expect(await save.text()).toContain("LINEAR_API_KEY is set in the environment");
    expect((await h.post("/settings/linear-key/delete")).status).toBe(409);
    expect(h.services.linearKey.source()).toBe("environment");
  });

  test("the sidebar links to the settings page and marks it current there", async () => {
    const h = createWebHarness();
    expect(await (await h.get("/")).text()).toContain('<a href="/settings" class="nav-item">');
    expect(await settingsPage(h)).toContain(
      '<a href="/settings" class="nav-item is-active" aria-current="page">',
    );
  });
});
