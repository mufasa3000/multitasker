import { describe, expect, test } from "bun:test";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";

/** Titles of the Slack thread rows inside the element with this id, in display order. */
function threadTitles(html: string, id: string): string[] {
  const start = html.indexOf(`id="${id}"`);
  if (start === -1) return [];
  const end = html.indexOf("</ul>", start);
  return [
    ...html.slice(start, end).matchAll(/<a class="todo-title slack-title"[^>]*>([^<]*)<\/a>/g),
  ].map((m) => m[1] ?? "");
}

/** The project selected in a thread row's "Project" select. */
function selectedProject(html: string, threadId: string): string | undefined {
  const row = new RegExp(`<li id="slack-${threadId}"[\\s\\S]*?</li>`).exec(html)?.[0] ?? "";
  return /<option value="([^"]*)" selected=""/.exec(row)?.[1];
}

function setup() {
  const h = createWebHarness();
  const alpha = h.services.projects.create({ name: "Alpha" }).id;
  return { h, alpha, inbox: h.services.projects.inbox().id };
}

let nextTs = 1768467600;

/** Record one check of Slack with these threads; returns their IDs in order. */
function check(h: WebHarness, threads: Record<string, unknown>[]): string[] {
  return h.services.slackThreads
    .recordCheck(
      threads.map((overrides) => {
        nextTs += 1;
        const ts = `${String(nextTs)}.000100`;
        return {
          channelId: "C1",
          threadTs: ts,
          latestTs: ts,
          channelName: "#alpha",
          permalink: `https://acme.slack.com/archives/C1/p${ts.replace(".", "")}`,
          title: "Thread",
          summary: "Asks for a review",
          ...overrides,
        };
      }),
    )
    .threads.map(({ thread }) => thread.id);
}

describe("the dashboard's Slack panel", () => {
  test("before the first check it says so and how to check", async () => {
    const { h } = setup();
    const html = await (await h.get("/")).text();
    expect(html).toContain("Slack hasn&#39;t been checked yet");
    expect(html).toContain("<code>/what-needs-my-attention</code>");
  });

  test("lists open threads by priority with links to Slack; low priority is collapsed; done is hidden", async () => {
    const { h, alpha } = setup();
    const [, , , handled] = check(h, [
      { title: "Medium one" },
      { title: "Low one", priority: "low" },
      { title: "High one", priority: "high", projectId: alpha },
      { title: "Handled one", priority: "high" },
    ]);
    h.services.slackThreads.setDone(handled ?? "", true);

    const html = await (await h.get("/")).text();

    expect(threadTitles(html, "dashboard-slack-list")).toEqual(["High one", "Medium one"]);
    expect(threadTitles(html, "dashboard-slack-low")).toEqual(["Low one"]);
    expect(html).not.toContain("Handled one");
    expect(html).toContain('Needs you in Slack <span class="count">3</span>');
    expect(html).toContain(
      'href="https://acme.slack.com/archives/C1/p1768467603000100" target="_blank" rel="noopener noreferrer"',
    );
    expect(html).toContain('Checked <time datetime="2026-01-15T09:00:00.000Z">');
  });

  test("follows the project filter, and says when nothing needs the owner there", async () => {
    const { h, alpha } = setup();
    const [inAlpha = ""] = check(h, [
      { title: "In Alpha", projectId: alpha },
      { title: "In the inbox" },
    ]);

    const filtered = await (await h.get(`/?project=${alpha}`)).text();
    expect(threadTitles(filtered, "dashboard-slack-list")).toEqual(["In Alpha"]);

    h.services.slackThreads.setDone(inAlpha, true);
    const empty = await (await h.get(`/?project=${alpha}`)).text();
    expect(empty).toContain("Nothing in Slack needs you here.");
  });

  test("marking a thread handled re-renders the dashboard for the same filter without it", async () => {
    const { h, alpha } = setup();
    const [id] = check(h, [{ title: "Reply to Bo", projectId: alpha }, { title: "Other" }]);

    const res = await h.htmxPost(`/slack-threads/${id ?? ""}/done`, {
      done: "true",
      view: "dashboard",
      projects: alpha,
    });

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="dashboard"');
    expect(html).toContain('id="sidebar-nav"');
    expect(threadTitles(html, "dashboard-slack-list")).toEqual([]);
    expect(h.services.slackThreads.get(id ?? "").done).toBe(true);
  });

  test("filing a thread under a project from the dashboard moves it there", async () => {
    const { h, alpha } = setup();
    const [id = ""] = check(h, [{ title: "Spec review" }]);

    const html = await (
      await h.htmxPost(`/slack-threads/${id}/project`, { project_id: alpha, view: "dashboard" })
    ).text();

    expect(selectedProject(html, id)).toBe(alpha);
    expect(h.services.slackThreads.get(id).projectId).toBe(alpha);
  });

  test("a plain form post goes back to the dashboard; an unknown project is not found", async () => {
    const { h } = setup();
    const [id = ""] = check(h, [{}]);

    const res = await h.post(`/slack-threads/${id}/done`, { done: "true", view: "dashboard" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/");

    const missing = await h.htmxPost(`/slack-threads/${id}/project`, { project_id: "nope" });
    expect(missing.status).toBe(404);
    expect(h.services.slackThreads.get(id).done).toBe(true);
  });
});

describe("a project's Slack section", () => {
  test("shows the project's open threads, and handled ones collapsed", async () => {
    const { h, alpha } = setup();
    const [, handled] = check(h, [
      { title: "Open in Alpha", projectId: alpha },
      { title: "Handled in Alpha", projectId: alpha },
      { title: "In the inbox" },
    ]);
    h.services.slackThreads.setDone(handled ?? "", true);

    const html = await (await h.get(`/projects/${alpha}`)).text();

    expect(threadTitles(html, "slack")).toEqual(["Open in Alpha"]);
    expect(threadTitles(html, "slack-done")).toEqual(["Handled in Alpha"]);
    expect(html).not.toContain("In the inbox");
  });

  test("the inbox page shows the threads not yet filed; filing one re-renders the section without it", async () => {
    const { h, alpha, inbox } = setup();
    const [id = ""] = check(h, [{ title: "To file" }]);

    const page = await (await h.get(`/projects/${inbox}`)).text();
    expect(threadTitles(page, "slack")).toEqual(["To file"]);

    const res = await h.htmxPost(`/slack-threads/${id}/project`, { project_id: alpha });
    const section = await res.text();
    expect(section).toContain('<section id="slack">');
    expect(threadTitles(section, "slack")).toEqual([]);
    expect(h.services.slackThreads.get(id).projectId).toBe(alpha);
  });

  test("reopening a handled thread from the project page", async () => {
    const { h, alpha } = setup();
    const [id = ""] = check(h, [{ title: "Done once", projectId: alpha }]);
    h.services.slackThreads.setDone(id, true);

    const section = await (await h.htmxPost(`/slack-threads/${id}/done`, { done: "false" })).text();

    expect(threadTitles(section, "slack")).toEqual(["Done once"]);
    expect(h.services.slackThreads.get(id).done).toBe(false);
  });
});
