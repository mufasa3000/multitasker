import { describe, expect, test } from "bun:test";
import { createWebHarness } from "../../../test/web-harness.ts";

function setup() {
  const h = createWebHarness();
  const save = (overrides: Record<string, string> = {}) =>
    h.services.snapshots.create({
      title: "Last 3 weeks",
      periodStart: "2026-01-01",
      periodEnd: "2026-01-15",
      body: "## Shipped\n- [XYZ-1](https://linear.app/acme/issue/XYZ-1) <b>done</b>",
      ...overrides,
    });
  return { h, save };
}

describe("snapshots pages", () => {
  test("the sidebar links to the snapshots list, which is empty at first", async () => {
    const { h } = setup();

    const dashboard = await (await h.get("/")).text();
    expect(dashboard).toMatch(/<a href="\/snapshots" class="nav-item"[^>]*>[\s\S]*?Snapshots/);

    const res = await h.get("/snapshots");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/<a href="\/snapshots" class="nav-item is-active" aria-current="page"/);
    expect(html).toContain("No snapshots yet.");
  });

  test("lists snapshots with their period, latest first, linking to each", async () => {
    const { h, save } = setup();
    const older = save({ title: "Week 1", periodStart: "2026-01-05", periodEnd: "2026-01-09" });
    const newer = save({ title: "Stand-up", periodStart: "2026-01-15" });

    const html = await (await h.get("/snapshots")).text();

    const links = [...html.matchAll(/<a href="\/snapshots\/([^"]+)">([^<]*)<\/a>/g)];
    expect(links.map((m) => [m[1], m[2]])).toEqual([
      [newer.id, "Stand-up"],
      [older.id, "Week 1"],
    ]);
    expect(html).toContain('<span class="note-date">2026-01-05 – 2026-01-09</span>');
    expect(html).toContain('<span class="note-date">2026-01-15</span>');
  });

  test("a snapshot's page renders its Markdown body safely", async () => {
    const { h, save } = setup();
    const snapshot = save();

    const res = await h.get(`/snapshots/${snapshot.id}`);

    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<h1>Last 3 weeks</h1>");
    expect(html).toContain("2026-01-01 – 2026-01-15 · saved 2026-01-15");
    expect(html).toContain("<h2>Shipped</h2>");
    expect(html).toContain('<a href="https://linear.app/acme/issue/XYZ-1">XYZ-1</a>');
    expect(html).toContain("&lt;b&gt;done&lt;/b&gt;");
  });

  test("deleting a snapshot goes back to the list", async () => {
    const { h, save } = setup();
    const snapshot = save();

    const res = await h.htmxPost(`/snapshots/${snapshot.id}/delete`);

    expect(res.status).toBe(200);
    expect(res.headers.get("HX-Redirect")).toBe("/snapshots");
    expect(h.services.snapshots.list()).toEqual([]);
  });

  test("unknown snapshot → 404", async () => {
    const { h } = setup();
    expect((await h.get("/snapshots/nope")).status).toBe(404);
    expect((await h.post("/snapshots/nope/delete")).status).toBe(404);
  });
});
