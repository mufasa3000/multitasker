import { describe, expect, test } from "bun:test";
import { fakeLinearReader, linearIssue } from "../../../test/fake-linear.ts";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";
import { LinearFetchError } from "../../sources/linear/types.ts";
import { localTime } from "../views/linear.tsx";

const MINUTE = 60_000;
const issueUrl = (identifier: string) => `https://linear.app/acme/issue/${identifier}`;

/** A web harness with Linear configured, answering from a fake reader. */
function withLinear(init: Parameters<typeof fakeLinearReader>[0] = {}) {
  const fake = fakeLinearReader(init);
  const h = createWebHarness({ linear: fake.reader });
  const alpha = h.services.projects.create({ name: "Alpha" }).id;
  return { h, fake, alpha };
}

/** A web harness without a Linear API key. */
function withoutLinear() {
  const h = createWebHarness();
  const alpha = h.services.projects.create({ name: "Alpha" }).id;
  return { h, alpha };
}

/** The page's auto-sync element (`hx-trigger="load"`), or "" when there is none. */
function autoSync(html: string): string {
  return /<div[^>]*hx-trigger="load"[^>]*>/.exec(html)?.[0] ?? "";
}

/** The decoded `hx-vals` of an element's opening tag. */
function vals(tag: string): unknown {
  const raw = /hx-vals="([^"]*)"/.exec(tag)?.[1] ?? "null";
  return JSON.parse(raw.replaceAll("&quot;", '"'));
}

/** Markup as the reader sees it: tags dropped, entities decoded, whitespace collapsed. */
function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** The "Fetch my Linear issues" control (button and status line), or "" when there is none. */
function fetchControl(html: string): string {
  return /<div id="linear-fetch"[\s\S]*?<\/form>[\s\S]*?<\/div>/.exec(html)?.[0] ?? "";
}

/** The row of the todo with this title. */
function row(html: string, title: string): string {
  return (
    [...html.matchAll(/<li id="todo-[^"]+"[\s\S]*?<\/li>/g)]
      .map(([li]) => li)
      .find((li) => li.includes(`<span class="todo-title">${title}</span>`)) ?? ""
  );
}

/** The visible text of a todo row's Linear issue chip, with its state; "" without one. */
function chipText(html: string, title: string): string {
  const chip =
    /<span class="linear-issue"[^>]*>(?:<a [^>]*>[^<]*<\/a>|<span class="linear-chip">[^<]*<\/span>)(?:<span class="linear-state[^"]*">[^<]*<\/span>)?<\/span>/.exec(
      row(html, title),
    );
  return textOf(chip?.[0] ?? "");
}

async function attached(h: WebHarness, projectId: string, title: string, identifier: string) {
  const todo = h.services.todos.create(projectId, { title });
  return await h.services.todos.attachIssue(todo.id, issueUrl(identifier));
}

describe("auto-sync on page load", () => {
  test("the dashboard sends one background sync for its filter, outside the fragment it replaces", async () => {
    const { h, alpha } = withLinear();
    const html = await (await h.get(`/?project=${alpha}`)).text();
    const tag = autoSync(html);
    expect(tag).toContain('hx-post="/linear/sync"');
    expect(tag).toContain('hx-target="#dashboard"');
    expect(tag).toContain('hx-swap="outerHTML"');
    expect(vals(tag)).toEqual({ view: "dashboard", projects: alpha });
    expect(html.match(/hx-trigger="load"/g)).toHaveLength(1);
    // The dashboard fragment, which todo actions and syncs swap in, doesn't carry it.
    const fragment = await (
      await h.htmxPost("/linear/sync", { force: "1", view: "dashboard", projects: alpha })
    ).text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(autoSync(fragment)).toBe("");
  });

  test("every project page, the inbox included, sends one for its todos", async () => {
    const { h, alpha } = withLinear();
    for (const id of [alpha, "inbox"]) {
      const html = await (await h.get(`/projects/${id}`)).text();
      const tag = autoSync(html);
      expect(tag).toContain('hx-post="/linear/sync"');
      expect(tag).toContain('hx-target="#todo-list"');
      expect(vals(tag)).toEqual({ project_id: id });
      expect(html.match(/hx-trigger="load"/g)).toHaveLength(1);
    }
  });

  test("without an API key no page syncs", async () => {
    const { h, alpha } = withoutLinear();
    for (const path of ["/", `/projects/${alpha}`, "/projects/inbox"]) {
      expect(autoSync(await (await h.get(path)).text())).toBe("");
    }
  });
});

describe("sync (POST /linear/sync)", () => {
  test("importing my issues responds with the dashboard fragment and the sidebar", async () => {
    const { h, fake } = withLinear({
      mine: [linearIssue("ABC-1", { title: "Imported one", priority: "high" })],
    });
    const res = await h.htmxPost("/linear/sync", { view: "dashboard", projects: "" });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(chipText(fragment, "Imported one")).toBe("ABC-1 · In Progress · Ada");
    expect(fragment).toMatch(/<nav id="sidebar-nav"[^>]*hx-swap-oob="true"/);
    expect(autoSync(fragment)).toBe("");
    expect(h.services.todos.list("inbox")).toMatchObject([{ title: "Imported one" }]);
    expect(fake.calls).toEqual(["listMyOpenIssues"]);
  });

  test("when nothing changed it answers 204 with no body", async () => {
    const { h, fake, alpha } = withLinear({ issues: { "ABC-1": linearIssue("ABC-1") } });
    await attached(h, alpha, "Has issue", "ABC-1");
    await h.htmxPost("/linear/sync", { project_id: alpha });
    fake.calls.length = 0;

    const res = await h.htmxPost("/linear/sync", { project_id: alpha });
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(fake.calls).toEqual([]);
  });

  test("forced (the button) imports again within the cache window and always responds with the fragment", async () => {
    const { h, fake } = withLinear();
    await h.htmxPost("/linear/sync", { view: "dashboard", projects: "" });
    const res = await h.htmxPost("/linear/sync", {
      force: "1",
      view: "dashboard",
      projects: "",
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toStartWith('<div id="dashboard"');
    expect(fake.calls).toEqual(["listMyOpenIssues", "listMyOpenIssues"]);
  });

  test("a project page refreshes only its own todos' issues and gets its todo list back", async () => {
    const { h, fake, alpha } = withLinear({
      issues: { "ABC-1": linearIssue("ABC-1"), "ABC-2": linearIssue("ABC-2") },
    });
    const beta = h.services.projects.create({ name: "Beta" }).id;
    await attached(h, alpha, "Mine", "ABC-1");
    await attached(h, beta, "Theirs", "ABC-2");
    await h.htmxPost("/linear/sync", { force: "1", view: "dashboard", projects: "" });
    h.clock.advance(6 * MINUTE);
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", { status: "In Review" });
    fake.calls.length = 0;

    const res = await h.htmxPost("/linear/sync", { project_id: alpha });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(chipText(fragment, "Mine")).toBe("ABC-1 · In Review · Ada");
    expect(fragment).not.toContain("Theirs");
    expect(fragment).toMatch(/<nav id="sidebar-nav"[^>]*hx-swap-oob="true"/);
    expect(fragment).not.toContain('id="linear-fetch"');
    expect(autoSync(fragment)).toBe("");
    expect(fake.calls).toContain("getIssue:ABC-1");
    expect(fake.calls).not.toContain("getIssue:ABC-2");
  });

  test("the dashboard refreshes the issues of the todos its filter shows", async () => {
    const { h, fake, alpha } = withLinear({
      issues: { "ABC-1": linearIssue("ABC-1"), "ABC-2": linearIssue("ABC-2") },
    });
    const beta = h.services.projects.create({ name: "Beta" }).id;
    await attached(h, alpha, "Mine", "ABC-1");
    await attached(h, beta, "Theirs", "ABC-2");
    h.clock.advance(6 * MINUTE);
    fake.calls.length = 0;

    await h.htmxPost("/linear/sync", { view: "dashboard", projects: beta });
    expect(fake.calls).toContain("getIssue:ABC-2");
    expect(fake.calls).not.toContain("getIssue:ABC-1");
  });

  test("an issue done in Linear ticks its todo and the list comes back with it under Done", async () => {
    const { h, fake, alpha } = withLinear({ issues: { "ABC-1": linearIssue("ABC-1") } });
    const todo = await attached(h, alpha, "Finish", "ABC-1");
    await h.htmxPost("/linear/sync", { project_id: alpha });
    h.clock.advance(6 * MINUTE);
    fake.outcomes.issues["ABC-1"] = linearIssue("ABC-1", {
      status: "Done",
      stateType: "completed",
    });

    const fragment = await (await h.htmxPost("/linear/sync", { project_id: alpha })).text();
    const done = /<ul id="done-todos"[\s\S]*?<\/ul>/.exec(fragment)?.[0] ?? "";
    expect(done).toContain("Finish");
    expect(h.services.todos.get(todo.id).done).toBe(true);
  });

  test("on the inbox page the response also updates the fetch status out of band", async () => {
    const { h } = withLinear({ mine: [linearIssue("ABC-1", { title: "New in inbox" })] });
    const res = await h.htmxPost("/linear/sync", { force: "1", project_id: "inbox" });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="todo-list"');
    expect(fragment).toContain("New in inbox");
    expect(fragment).toMatch(/<div id="linear-fetch" class="linear-fetch" hx-swap-oob="true"/);
    const at = h.clock.now().toISOString();
    expect(fragment).toContain(`Last fetched <time datetime="${at}">${localTime(at)}</time>`);
  });

  test("without an API key it calls nothing: 204, or the fragment when forced", async () => {
    const { h } = withoutLinear();
    const res = await h.htmxPost("/linear/sync", { view: "dashboard", projects: "" });
    expect(res.status).toBe(204);
    const forced = await h.htmxPost("/linear/sync", {
      force: "1",
      view: "dashboard",
      projects: "",
    });
    expect(forced.status).toBe(200);
    expect(await forced.text()).toStartWith('<div id="dashboard"');
  });

  test("a plain form (no htmx) redirects back to the page it came from", async () => {
    const { h, alpha } = withLinear();
    const dashboard = await h.post("/linear/sync", {
      force: "1",
      view: "dashboard",
      projects: alpha,
    });
    expect(dashboard.status).toBe(303);
    expect(dashboard.headers.get("location")).toBe(`/?project=${alpha}`);
    const inbox = await h.post("/linear/sync", { force: "1", project_id: "inbox" });
    expect(inbox.status).toBe(303);
    expect(inbox.headers.get("location")).toBe("/projects/inbox");
  });

  test("an unknown project → 404", async () => {
    const { h } = withLinear();
    expect((await h.htmxPost("/linear/sync", { project_id: "nope" })).status).toBe(404);
    expect((await h.htmxPost("/linear/sync", {})).status).toBe(404);
  });
});

describe("Fetch my Linear issues", () => {
  test("the dashboard and the inbox page offer the button, posting a forced sync", async () => {
    const { h, alpha } = withLinear();
    const dashboard = fetchControl(await (await h.get(`/?project=${alpha}`)).text());
    expect(dashboard).toMatch(/<form[^>]*hx-post="\/linear\/sync"[^>]*hx-target="#dashboard"/);
    expect(dashboard).toContain('<input type="hidden" name="force" value="1"');
    expect(dashboard).toContain('<input type="hidden" name="view" value="dashboard"');
    expect(dashboard).toContain(`<input type="hidden" name="projects" value="${alpha}"`);
    expect(dashboard).toMatch(/<button type="submit">Fetch my Linear issues<\/button>/);
    expect(dashboard).toContain("Not fetched yet");

    const inbox = fetchControl(await (await h.get("/projects/inbox")).text());
    expect(inbox).toMatch(/<form[^>]*hx-post="\/linear\/sync"[^>]*hx-target="#todo-list"/);
    expect(inbox).toContain('<input type="hidden" name="project_id" value="inbox"');
    expect(inbox).toContain("Fetch my Linear issues");
  });

  test("other project pages don't", async () => {
    const { h, alpha } = withLinear();
    const html = await (await h.get(`/projects/${alpha}`)).text();
    expect(html).not.toContain("Fetch my Linear issues");
  });

  test("after a fetch the status line shows its local time", async () => {
    const { h } = withLinear();
    await h.htmxPost("/linear/sync", { force: "1", view: "dashboard", projects: "" });
    const at = h.clock.now().toISOString();
    for (const path of ["/", "/projects/inbox"]) {
      const control = fetchControl(await (await h.get(path)).text());
      expect(control).toContain(`Last fetched <time datetime="${at}">${localTime(at)}</time>`);
    }
  });

  test("a failed fetch shows why", async () => {
    const { h } = withLinear({
      mine: new LinearFetchError("unauthorized", "Linear rejected the key"),
    });
    const fragment = await (
      await h.htmxPost("/linear/sync", { force: "1", view: "dashboard", projects: "" })
    ).text();
    expect(textOf(fetchControl(fragment))).toContain("Couldn't fetch — Linear rejected the key");
    expect(fetchControl(await (await h.get("/projects/inbox")).text())).toContain(
      "Linear rejected the key",
    );
  });

  test("without an API key the button is disabled, says Linear is not configured and links to settings", async () => {
    const { h } = withoutLinear();
    for (const path of ["/", "/projects/inbox"]) {
      const control = fetchControl(await (await h.get(path)).text());
      expect(control).toMatch(
        /<button type="submit" disabled=""[^>]*>Linear not configured<\/button>/,
      );
      expect(control).not.toContain("Fetch my Linear issues");
      expect(control).toContain('<a href="/settings">Add an API key</a>');
    }
  });
});

describe("issue chip on todo rows", () => {
  test("fresh: identifier, status and assignee, linked to the issue in a new tab, on both pages", async () => {
    const { h, alpha } = withLinear({
      issues: { "ABC-1": linearIssue("ABC-1", { title: "Ship the thing" }) },
    });
    await attached(h, alpha, "Tracked", "ABC-1");
    for (const path of ["/", `/projects/${alpha}`]) {
      const html = await (await h.get(path)).text();
      expect(chipText(html, "Tracked")).toBe("ABC-1 · In Progress · Ada");
      expect(row(html, "Tracked")).toContain(
        '<a class="linear-chip" href="https://linear.app/acme/issue/ABC-1/some-title" target="_blank" rel="noopener noreferrer" title="Ship the thing">',
      );
    }
  });

  test("an issue without an assignee says Unassigned", async () => {
    const { h, alpha } = withLinear({
      issues: { "ABC-1": linearIssue("ABC-1", { assignee: null }) },
    });
    await attached(h, alpha, "Nobody", "ABC-1");
    const html = await (await h.get(`/projects/${alpha}`)).text();
    expect(chipText(html, "Nobody")).toBe("ABC-1 · In Progress · Unassigned");
  });

  test("stale: the last values, marked stale with the reason", async () => {
    const { h, fake, alpha } = withLinear({ issues: { "ABC-1": linearIssue("ABC-1") } });
    await attached(h, alpha, "Old news", "ABC-1");
    h.clock.advance(6 * MINUTE);
    fake.outcomes.issues["ABC-1"] = new LinearFetchError("network", "Linear is unreachable");
    await h.htmxPost("/linear/sync", { project_id: alpha });
    const html = await (await h.get(`/projects/${alpha}`)).text();
    expect(chipText(html, "Old news")).toBe(
      "ABC-1 · In Progress · Ada stale — Linear is unreachable",
    );
  });

  test("couldn't load: the identifier linked to the pasted URL, with the reason", async () => {
    const { h, alpha } = withLinear();
    await attached(h, alpha, "Missing", "ABC-9");
    const html = await (await h.get(`/projects/${alpha}`)).text();
    expect(chipText(html, "Missing")).toBe(
      "ABC-9 couldn't load — not found in Linear (or no access)",
    );
    expect(row(html, "Missing")).toContain(`href="${issueUrl("ABC-9")}"`);
  });

  test("without an API key: the identifier and 'Linear not configured'", async () => {
    const { h, alpha } = withoutLinear();
    await attached(h, alpha, "Offline", "ABC-1");
    for (const path of ["/", `/projects/${alpha}`]) {
      const html = await (await h.get(path)).text();
      expect(chipText(html, "Offline")).toBe("ABC-1 Linear not configured");
      expect(row(html, "Offline")).toContain(`href="${issueUrl("ABC-1")}"`);
    }
  });

  test("a link from Linear that isn't a Linear issue URL is never used", async () => {
    const { h, alpha } = withLinear({
      issues: { "ABC-1": linearIssue("ABC-1", { url: "javascript:alert(1)" }) },
    });
    await attached(h, alpha, "Odd", "ABC-1");
    const html = await (await h.get(`/projects/${alpha}`)).text();
    expect(html).not.toContain("javascript:");
    expect(row(html, "Odd")).toContain(`href="${issueUrl("ABC-1")}"`);
  });

  test("todos without an issue have no chip", async () => {
    const { h, alpha } = withLinear();
    h.services.todos.create(alpha, { title: "Plain" });
    const html = await (await h.get(`/projects/${alpha}`)).text();
    expect(row(html, "Plain")).not.toContain('class="linear-issue"');
  });
});
