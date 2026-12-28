import { describe, expect, test } from "bun:test";
import { renderMarkdown } from "./markdown.ts";

describe("renderMarkdown", () => {
  test("renders GitHub-flavoured Markdown", () => {
    const html = renderMarkdown(
      [
        "## Decisions",
        "",
        "- **Ship** on *Friday*",
        "- [x] Agree scope",
        "",
        "| Owner | Task |",
        "| --- | --- |",
        "| Ana | `deploy` |",
        "",
        "See [the plan](https://example.com/plan).",
      ].join("\n"),
    );
    expect(html).toContain("<h2>Decisions</h2>");
    expect(html).toContain("<li><strong>Ship</strong> on <em>Friday</em></li>");
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("<td>Ana</td>");
    expect(html).toContain("<code>deploy</code>");
    expect(html).toContain('<a href="https://example.com/plan">the plan</a>');
  });

  test("keeps single line breaks, as a pasted transcript needs", () => {
    expect(renderMarkdown("Ana: hi\nBo: hello")).toBe("<p>Ana: hi<br>Bo: hello</p>\n");
  });

  test("shows raw HTML as text", () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\nhi <img src=x onerror="alert(1)">');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  test.each([
    "[x](javascript:alert(1))",
    "[x](  JavaScript:alert(1))",
    "<javascript:alert(1)>",
    "[x](data:text/html,hi)",
    "[x](vbscript:msgbox)",
    "![x](javascript:alert(1))",
  ])("drops an unsafe URL: %s", (source) => {
    const html = renderMarkdown(source);
    expect(html).not.toContain("href=");
    expect(html).not.toContain("src=");
  });

  test("escapes entities in URLs so the browser cannot decode them into a scheme", () => {
    expect(renderMarkdown("[x](javascript&colon;alert(1))")).toContain(
      'href="javascript&amp;colon;alert(1)"',
    );
  });

  test.each([
    ["[x](https://e.com/?a=1&b=2)", 'href="https://e.com/?a=1&amp;b=2"'],
    ["[x](mailto:a@example.com)", 'href="mailto:a@example.com"'],
    ["[x](/projects/p1)", 'href="/projects/p1"'],
    ["[x](#top)", 'href="#top"'],
  ])("keeps a safe URL: %s", (source, expected) => {
    expect(renderMarkdown(source)).toContain(expected);
  });
});
