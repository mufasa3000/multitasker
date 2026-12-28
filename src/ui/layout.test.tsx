import { expect, test } from "bun:test";
import { Hono } from "hono";
import { Layout } from "./layout.tsx";

async function render(title: string): Promise<string> {
  const app = new Hono().get("/", (c) =>
    c.html(
      <Layout title={title}>
        <p>hello</p>
      </Layout>,
    ),
  );
  return await (await app.request("/")).text();
}

test("Layout renders a full page with title, htmx script and children", async () => {
  const html = await render("Projects");
  expect(html).toStartWith("<!DOCTYPE html>");
  expect(html).toContain("<title>Projects · Multitasker</title>");
  expect(html).toContain('<script src="/static/htmx.min.js"></script>');
  expect(html).toContain("<p>hello</p>");
});

test("Layout escapes the title", async () => {
  const html = await render("<script>x</script>");
  expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
  expect(html).not.toContain("<title><script>");
});

test("Layout follows the system light/dark setting and links to the dashboard", async () => {
  const html = await render("Projects");
  expect(html).toContain('<meta name="color-scheme" content="light dark"');
  expect(html).toMatch(/@media \(prefers-color-scheme: dark\)/);
  expect(html).toMatch(/<a href="\/" class="nav-item[^"]*"[^>]*>[\s\S]*?Dashboard/);
  expect(html).not.toMatch(/<script>/);
});
