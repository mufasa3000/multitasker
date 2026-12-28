import { describe, expect, test } from "bun:test";
import { createWebHarness, type WebHarness } from "../../../test/web-harness.ts";

/** Link titles in the links list, in display order. */
function linkTitles(html: string): string[] {
  return [...html.matchAll(/<a class="link-title" [^>]*>([^<]*)<\/a>/g)].map((m) => m[1] ?? "");
}

function setup(): { h: WebHarness; projectId: string } {
  const h = createWebHarness();
  const projectId = h.services.projects.create({ name: "Project" }).id;
  return { h, projectId };
}

const roadmap = (overrides: Record<string, string> = {}) => ({
  url: "https://example.com/roadmap",
  title: "Roadmap",
  description: "Quarterly plan\nowned by product",
  ...overrides,
});

describe("add link (POST /projects/:id/links)", () => {
  test("the project page has an add form that swaps the links section", async () => {
    const { h, projectId } = setup();
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain('<section id="links"');
    expect(html).toContain(
      `hx-post="/projects/${projectId}/links" hx-target="#links" hx-swap="outerHTML"`,
    );
  });

  test("AC-8.1: the link appears with title and description; the title opens the URL in a new tab", async () => {
    const { h, projectId } = setup();
    const res = await h.htmxPost(`/projects/${projectId}/links`, roadmap());
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<section id="links"');
    expect(fragment).toContain(
      '<a class="link-title" href="https://example.com/roadmap" target="_blank" rel="noopener noreferrer">Roadmap</a>',
    );
    expect(fragment).toContain('<p class="text">Quarterly plan\nowned by product</p>');
    expect(h.services.links.list(projectId)).toHaveLength(1);
  });

  test("links are listed newest first", async () => {
    const { h, projectId } = setup();
    await h.htmxPost(`/projects/${projectId}/links`, roadmap({ title: "First" }));
    await h.htmxPost(`/projects/${projectId}/links`, roadmap({ title: "Second" }));
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(linkTitles(html)).toEqual(["Second", "First"]);
  });

  test.each([
    ["url", { url: "" }, "URL is required"],
    ["title", { title: " " }, "Title is required"],
    ["description", { description: "\n" }, "Description is required"],
  ])("AC-8.2: an empty %s saves nothing and names the field", async (_f, overrides, message) => {
    const { h, projectId } = setup();
    const res = await h.htmxPost(`/projects/${projectId}/links`, roadmap(overrides));
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith('<section id="links"');
    expect(fragment).toContain(message);
    expect(h.services.links.list(projectId)).toHaveLength(0);
  });

  test.each(["javascript:alert(1)", "example.com", "ftp://example.com/file"])(
    "AC-8.3: URL %p saves nothing and says it must start with http:// or https://",
    async (url) => {
      const { h, projectId } = setup();
      const res = await h.htmxPost(`/projects/${projectId}/links`, roadmap({ url }));
      expect(res.status).toBe(422);
      const fragment = await res.text();
      expect(fragment).toContain("URL must start with http:// or https://");
      expect(fragment).not.toContain(`href="${url}"`);
      expect(h.services.links.list(projectId)).toHaveLength(0);
    },
  );

  test("a rejected form keeps what was typed", async () => {
    const { h, projectId } = setup();
    const fragment = await (
      await h.htmxPost(`/projects/${projectId}/links`, roadmap({ url: "example.com" }))
    ).text();
    expect(fragment).toContain('value="example.com"');
    expect(fragment).toContain('value="Roadmap"');
  });

  test("link text is displayed literally (escaped)", async () => {
    const { h, projectId } = setup();
    await h.htmxPost(
      `/projects/${projectId}/links`,
      roadmap({ title: "<img src=x>", description: "<script>alert(1)</script>" }),
    );
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
  });

  test("plain form add redirects to the project page", async () => {
    const { h, projectId } = setup();
    const res = await h.post(`/projects/${projectId}/links`, roadmap());
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown project → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/projects/nope/links", roadmap())).status).toBe(404);
  });
});

describe("edit link (POST /links/:id)", () => {
  test("AC-8.4: each link has an inline edit form that swaps the item", async () => {
    const { h, projectId } = setup();
    const link = h.services.links.create(projectId, roadmap());
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toContain(
      `hx-post="/links/${link.id}" hx-target="#link-${link.id}" hx-swap="outerHTML"`,
    );
  });

  test("AC-8.4: htmx edit returns the item with the new URL, title and description", async () => {
    const { h, projectId } = setup();
    const link = h.services.links.create(projectId, roadmap());
    const res = await h.htmxPost(`/links/${link.id}`, {
      url: "http://example.org/plan",
      title: "Plan",
      description: "Updated",
    });
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith(`<li id="link-${link.id}"`);
    expect(fragment).toContain('href="http://example.org/plan" target="_blank"');
    expect(linkTitles(fragment)).toEqual(["Plan"]);
    expect(fragment).toContain("Updated");
  });

  test("AC-8.4: edits follow the same validation; a javascript: URL returns 422 and changes nothing", async () => {
    const { h, projectId } = setup();
    const link = h.services.links.create(projectId, roadmap());
    const res = await h.htmxPost(`/links/${link.id}`, roadmap({ url: "javascript:alert(1)" }));
    expect(res.status).toBe(422);
    const fragment = await res.text();
    expect(fragment).toStartWith(`<li id="link-${link.id}"`);
    expect(fragment).toContain("<details open");
    expect(fragment).toContain("URL must start with http:// or https://");
    expect(fragment).not.toContain('href="javascript:');
    expect(h.services.links.get(link.id).url).toBe("https://example.com/roadmap");
  });

  test("plain form edit redirects to the project page", async () => {
    const { h, projectId } = setup();
    const link = h.services.links.create(projectId, roadmap());
    const res = await h.post(`/links/${link.id}`, roadmap({ title: "New" }));
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown link → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/links/nope", roadmap())).status).toBe(404);
  });
});

describe("delete link (POST /links/:id/delete)", () => {
  test("AC-8.5: delete buttons ask for confirmation and swap the links section", async () => {
    const { h, projectId } = setup();
    const link = h.services.links.create(projectId, roadmap());
    const html = await (await h.get(`/projects/${projectId}`)).text();
    expect(html).toMatch(
      new RegExp(
        `hx-post="/links/${link.id}/delete" hx-target="#links" hx-swap="outerHTML" hx-confirm="[^"]*Roadmap`,
      ),
    );
  });

  test("AC-8.5: htmx delete removes it from the page and the overview", async () => {
    const { h, projectId } = setup();
    const link = h.services.links.create(projectId, roadmap());
    h.services.links.create(projectId, roadmap({ title: "Kept" }));
    const res = await h.htmxPost(`/links/${link.id}/delete`);
    expect(res.status).toBe(200);
    const fragment = await res.text();
    expect(fragment).toStartWith('<section id="links"');
    expect(linkTitles(fragment)).toEqual(["Kept"]);
    expect((await h.services.overview.get(projectId)).links.map((l) => l.title)).toEqual(["Kept"]);
  });

  test("plain form delete redirects to the project page", async () => {
    const { h, projectId } = setup();
    const link = h.services.links.create(projectId, roadmap());
    const res = await h.post(`/links/${link.id}/delete`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/projects/${projectId}`);
  });

  test("unknown link → 404", async () => {
    const { h } = setup();
    expect((await h.htmxPost("/links/nope/delete")).status).toBe(404);
  });
});
