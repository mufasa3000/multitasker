import { describe, expect, test } from "bun:test";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";

/** Todo titles inside the list with this id, in display order. */
function titlesIn(html: string, listId: string): string[] {
  const list = new RegExp(`<ul id="${listId}"[^>]*>([\\s\\S]*?)</ul>`).exec(html)?.[1] ?? "";
  return [...list.matchAll(/<span class="todo-title">([^<]*)<\/span>/g)].map((m) => m[1] ?? "");
}

/** [title, project name] of every todo row, in display order. */
function rows(html: string): [string, string][] {
  return [...html.matchAll(/<li id="todo-[^"]+"[\s\S]*?<\/li>/g)].map(([row]) => [
    /<span class="todo-title">([^<]*)<\/span>/.exec(row)?.[1] ?? "",
    /<a class="project-chip"[^>]*>([^<]*)<\/a>/.exec(row)?.[1] ?? "",
  ]);
}

/** The count in a priority group's heading, or 0 when the group isn't shown (no open todos). */
function groupCount(html: string, priority: string): number {
  if (!html.includes(`data-priority="${priority}"`)) return 0;
  const match = new RegExp(
    `<section class="todo-group" data-priority="${priority}">[\\s\\S]*?<span class="count">(\\d+)</span>`,
  ).exec(html);
  return Number(match?.[1] ?? Number.NaN);
}

/** The count on the collapsed Done section, or 0 when it isn't shown. */
function doneCount(html: string): number {
  if (!html.includes('id="dashboard-done-group"')) return 0;
  const match = /<summary>\s*Done <span class="count">(\d+)<\/span>/.exec(html);
  return Number(match?.[1] ?? Number.NaN);
}

/** The `href` of the filter chip for a project. */
function chipHref(html: string, projectId: string): string | undefined {
  const tag = new RegExp(`<a [^>]*data-project="${projectId}"[^>]*>`).exec(html)?.[0] ?? "";
  return /href="([^"]*)"/.exec(tag)?.[1]?.replaceAll("&amp;", "&");
}

function setup(): { h: WebHarness; alpha: string; beta: string } {
  const h = createWebHarness();
  const alpha = h.services.projects.create({ name: "Alpha" }).id;
  const beta = h.services.projects.create({ name: "Beta" }).id;
  return { h, alpha, beta };
}

describe("dashboard (GET /)", () => {
  test("AC-13.1: lists every open todo of every project under High, Medium and Low, with project names", async () => {
    const { h, alpha, beta } = setup();
    h.services.todos.create(alpha, { title: "A low", priority: "low" });
    h.services.todos.create(beta, { title: "B high", priority: "high" });
    h.services.todos.create(alpha, { title: "A medium" });
    h.services.todos.create(alpha, { title: "A high", priority: "high" });

    const html = await (await h.get("/")).text();

    expect(titlesIn(html, "dashboard-high")).toEqual(["B high", "A high"]);
    expect(titlesIn(html, "dashboard-medium")).toEqual(["A medium"]);
    expect(titlesIn(html, "dashboard-low")).toEqual(["A low"]);
    expect(html.indexOf('id="dashboard-high"')).toBeLessThan(html.indexOf('id="dashboard-medium"'));
    expect(html.indexOf('id="dashboard-medium"')).toBeLessThan(html.indexOf('id="dashboard-low"'));
    expect(rows(html)).toEqual([
      ["B high", "Beta"],
      ["A high", "Alpha"],
      ["A medium", "Alpha"],
      ["A low", "Alpha"],
    ]);
  });

  test("AC-13.2: done todos sit in a collapsed Done section at the bottom with their count", async () => {
    const { h, alpha } = setup();
    h.services.todos.create(alpha, { title: "Open" });
    const done = h.services.todos.create(alpha, { title: "Finished", priority: "high" });
    h.services.todos.toggle(done.id);

    const html = await (await h.get("/")).text();

    expect(titlesIn(html, "dashboard-high")).toEqual([]);
    expect(titlesIn(html, "dashboard-done")).toEqual(["Finished"]);
    expect(html).toMatch(
      /<details[^>]*class="done-group"[^>]*>\s*<summary>[\s\S]*?Done[\s\S]*?1[\s\S]*?<\/summary>/,
    );
    expect(html.indexOf('id="dashboard-medium"')).toBeLessThan(html.indexOf('id="dashboard-done"'));
  });

  test("AC-13.3: group headings show open counts per priority and the Done section its count, for the current filter", async () => {
    const { h, alpha, beta } = setup();
    h.services.todos.create(alpha, { title: "1", priority: "high" });
    h.services.todos.create(alpha, { title: "2" });
    h.services.todos.create(beta, { title: "3", priority: "high" });
    const done = h.services.todos.create(beta, { title: "4", priority: "low" });
    h.services.todos.toggle(done.id);

    const all = await (await h.get("/")).text();
    expect([
      groupCount(all, "high"),
      groupCount(all, "medium"),
      groupCount(all, "low"),
      doneCount(all),
    ]).toEqual([2, 1, 0, 1]);

    const filtered = await (await h.get(`/?project=${beta}`)).text();
    expect(groupCount(filtered, "high")).toBe(1);
    expect(groupCount(filtered, "medium")).toBe(0);
    expect(doneCount(filtered)).toBe(1);
  });

  test("the dashboard has no summary stat cards above the filter", async () => {
    const { h, alpha } = setup();
    h.services.todos.create(alpha, { title: "1", priority: "high" });
    const html = await (await h.get("/")).text();
    expect(html).not.toContain('class="stats"');
    expect(html).not.toContain("data-stat=");
  });

  test("with only the built-in Unassigned inbox, todos can be added to it right away", async () => {
    // The inbox always exists (feature 003), so the AC-13.6 "no projects" empty state no longer
    // appears.
    const h = createWebHarness();
    const html = await (await h.get("/")).text();
    expect(html).not.toContain("Create your first project");
    expect(html).toContain('<option value="inbox" selected="">Unassigned</option>');
  });

  test("todo text and project names are displayed literally (escaped)", async () => {
    const h = createWebHarness();
    const id = h.services.projects.create({ name: "<b>P</b>" }).id;
    h.services.todos.create(id, { title: "<script>alert(1)</script>" });
    const html = await (await h.get("/")).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<b>P</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("dashboard project filter", () => {
  test("AC-14.1: ?project= shows only that project's todos and its chip is active", async () => {
    const { h, alpha, beta } = setup();
    h.services.todos.create(alpha, { title: "From alpha" });
    h.services.todos.create(beta, { title: "From beta" });

    const html = await (await h.get(`/?project=${alpha}`)).text();

    expect(rows(html)).toEqual([["From alpha", "Alpha"]]);
    expect(html).toMatch(
      new RegExp(`<a [^>]*class="chip chip-project is-active"[^>]*data-project="${alpha}"`),
    );
    expect(chipHref(html, alpha)).toBe("/");
    expect(chipHref(html, beta)).toBe(`/?project=${alpha}&project=${beta}`);
  });

  test("AC-14.2: several projects can be selected; clicking one again removes it", async () => {
    const { h, alpha, beta } = setup();
    const gamma = h.services.projects.create({ name: "Gamma" }).id;
    h.services.todos.create(alpha, { title: "A" });
    h.services.todos.create(beta, { title: "B" });
    h.services.todos.create(gamma, { title: "G" });

    const html = await (await h.get(`/?project=${alpha}&project=${beta}`)).text();

    expect(rows(html).map(([title]) => title)).toEqual(["A", "B"]);
    expect(chipHref(html, alpha)).toBe(`/?project=${beta}`);
    expect(chipHref(html, beta)).toBe(`/?project=${alpha}`);
    expect(chipHref(html, gamma)).toBe(`/?project=${alpha}&project=${beta}&project=${gamma}`);
  });

  test("AC-14.3: the All projects chip clears the filter and is active without one", async () => {
    const { h, alpha } = setup();
    const filtered = await (await h.get(`/?project=${alpha}`)).text();
    expect(filtered).toMatch(/<a href="\/" class="chip"[^>]*>[\s\S]*?All projects/);
    const all = await (await h.get("/")).text();
    expect(all).toMatch(/<a href="\/" class="chip is-active"[^>]*>[\s\S]*?All projects/);
  });

  test("AC-14.4: unknown project IDs in the URL are ignored", async () => {
    const { h, alpha } = setup();
    h.services.todos.create(alpha, { title: "Visible" });
    const res = await h.get("/?project=nope");
    expect(res.status).toBe(200);
    expect(rows(await res.text())).toEqual([["Visible", "Alpha"]]);
  });

  test("the Unassigned inbox's chip comes first, then the projects alphabetically", async () => {
    const { h, alpha, beta } = setup();
    const html = await (await h.get("/")).text();
    const filter = /<nav class="filter"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
    expect([...filter.matchAll(/data-project="([^"]*)"/g)].map((m) => m[1])).toEqual([
      "inbox",
      alpha,
      beta,
    ]);
  });

  test("the filter chips are boosted links so filtering does not reload the page", async () => {
    const { h } = setup();
    const html = await (await h.get("/")).text();
    expect(html).toMatch(/<nav class="filter"[^>]*hx-boost="true"/);
  });
});

describe("dashboard add (POST /todos)", () => {
  test("AC-14.5: with exactly one project filtered, the add form preselects it", async () => {
    const { h, beta } = setup();
    const html = await (await h.get(`/?project=${beta}`)).text();
    expect(html).toMatch(new RegExp(`<option value="${beta}" selected`));
  });

  test("AC-13.5: adds a todo to the chosen project with the chosen priority and returns the dashboard", async () => {
    const { h, alpha, beta } = setup();
    h.services.todos.create(alpha, { title: "Existing" });

    const res = await h.htmxPost("/todos", {
      project_id: beta,
      title: "Call vendor",
      priority: "high",
      details: "",
      view: "dashboard",
      projects: "",
    });

    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(titlesIn(fragment, "dashboard-high")).toEqual(["Call vendor"]);
    expect(h.services.todos.list(beta)).toMatchObject([{ title: "Call vendor", priority: "high" }]);
  });

  test("AC-13.5: an empty title saves nothing and shows 'Title is required' in the add form", async () => {
    const { h, alpha } = setup();
    const res = await h.htmxPost("/todos", {
      project_id: alpha,
      title: "  ",
      priority: "low",
      view: "dashboard",
      projects: alpha,
    });
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(fragment).toContain("Title is required");
    expect(fragment).toMatch(/<option value="low" selected/);
    expect(h.services.todos.list(alpha)).toEqual([]);
  });

  test("a missing or unknown project shows a message and saves nothing", async () => {
    const { h, alpha } = setup();
    const res = await h.htmxPost("/todos", { project_id: "", title: "x", view: "dashboard" });
    expect(res.status).toBe(422);
    expect(await res.text()).toContain("Choose a project");
    expect(h.services.todos.list(alpha)).toEqual([]);
  });

  test("a plain form add redirects back to the dashboard with the same filter", async () => {
    const { h, alpha } = setup();
    const res = await h.post("/todos", {
      project_id: alpha,
      title: "x",
      view: "dashboard",
      projects: alpha,
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/?project=${alpha}`);
  });
});

describe("todo actions from the dashboard", () => {
  const dashboardVals = (projects: string) =>
    `{&quot;view&quot;:&quot;dashboard&quot;,&quot;projects&quot;:&quot;${projects}&quot;}`;

  test("dashboard controls swap the dashboard and carry the view and filter", async () => {
    const { h, alpha } = setup();
    const todo = h.services.todos.create(alpha, { title: "x" });
    const html = await (await h.get(`/?project=${alpha}`)).text();
    expect(html).toContain(
      `hx-post="/todos/${todo.id}/toggle" hx-target="#dashboard" hx-swap="outerHTML" hx-vals="${dashboardVals(alpha)}"`,
    );
    expect(html).toContain(
      `hx-post="/todos/${todo.id}/priority" hx-trigger="change" hx-target="#dashboard" hx-swap="outerHTML" hx-vals="${dashboardVals(alpha)}"`,
    );
  });

  test("AC-13.4: ticking a todo moves it to Done, updates counts and keeps the filter", async () => {
    const { h, alpha, beta } = setup();
    const todo = h.services.todos.create(alpha, { title: "Ship it", priority: "high" });
    h.services.todos.create(alpha, { title: "Other" });
    h.services.todos.create(beta, { title: "Not shown" });

    const res = await h.htmxPost(`/todos/${todo.id}/toggle`, {
      view: "dashboard",
      projects: alpha,
    });

    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(titlesIn(fragment, "dashboard-high")).toEqual([]);
    expect(titlesIn(fragment, "dashboard-medium")).toEqual(["Other"]);
    expect(titlesIn(fragment, "dashboard-done")).toEqual(["Ship it"]);
    expect(groupCount(fragment, "high")).toBe(0);
    expect(doneCount(fragment)).toBe(1);
    expect(fragment).not.toContain("Not shown");
  });

  test("AC-15.2: the response also updates the sidebar counts out of band", async () => {
    const { h, alpha } = setup();
    const todo = h.services.todos.create(alpha, { title: "x" });
    h.services.todos.create(alpha, { title: "y" });
    const fragment = await (
      await h.htmxPost(`/todos/${todo.id}/toggle`, { view: "dashboard", projects: "" })
    ).text();
    expect(fragment).toMatch(/<nav id="sidebar-nav"[^>]*hx-swap-oob="true"/);
    expect(fragment).toContain('title="1 open"');
  });

  test("AC-12.3: changing priority re-orders the dashboard", async () => {
    const { h, alpha } = setup();
    const todo = h.services.todos.create(alpha, { title: "Move me" });
    const fragment = await (
      await h.htmxPost(`/todos/${todo.id}/priority`, {
        priority: "high",
        view: "dashboard",
        projects: "",
      })
    ).text();
    expect(titlesIn(fragment, "dashboard-high")).toEqual(["Move me"]);
    expect(h.services.todos.get(todo.id).priority).toBe("high");
  });

  test("deleting from the dashboard returns the dashboard without the todo", async () => {
    const { h, alpha } = setup();
    const gone = h.services.todos.create(alpha, { title: "Gone" });
    h.services.todos.create(alpha, { title: "Stays" });
    const fragment = await (
      await h.htmxPost(`/todos/${gone.id}/delete`, { view: "dashboard", projects: "" })
    ).text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(rows(fragment)).toEqual([["Stays", "Alpha"]]);
  });

  test("editing from the dashboard re-renders the dashboard for the same filter", async () => {
    const { h, alpha, beta } = setup();
    const todo = h.services.todos.create(alpha, { title: "Old" });
    h.services.todos.create(beta, { title: "Not shown" });
    const res = await h.htmxPost(`/todos/${todo.id}`, {
      title: "New",
      details: "",
      view: "dashboard",
      projects: alpha,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("hx-retarget")).toBe("#dashboard");
    const fragment = await res.text();
    expect(fragment).toStartWith('<div id="dashboard"');
    expect(rows(fragment)).toEqual([["New", "Alpha"]]);
    expect(fragment).toMatch(/<nav id="sidebar-nav"[^>]*hx-swap-oob="true"/);
  });

  test("a rejected edit from the dashboard re-renders just the row, in dashboard form", async () => {
    const { h, alpha } = setup();
    const todo = h.services.todos.create(alpha, { title: "Old" });
    const res = await h.htmxPost(`/todos/${todo.id}`, {
      title: " ",
      details: "",
      view: "dashboard",
      projects: "",
    });
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith(`<li id="todo-${todo.id}"`);
    expect(fragment).toContain("Title is required");
    expect(rows(fragment)).toEqual([["Old", "Alpha"]]);
    expect(fragment).toContain('hx-target="#dashboard"');
  });

  test("plain form toggles from the dashboard redirect back to it with the filter", async () => {
    const { h, alpha } = setup();
    const todo = h.services.todos.create(alpha, { title: "x" });
    const res = await h.post(`/todos/${todo.id}/toggle`, { view: "dashboard", projects: alpha });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/?project=${alpha}`);
  });
});
