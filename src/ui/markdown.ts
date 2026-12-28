import { Marked } from "marked";

/** URL schemes a link or image may use. Relative URLs resolve against an http base and pass. */
const SAFE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const RELATIVE_BASE = "http://relative.invalid/";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes every HTML special character, `&` included, so entities reach the browser as text. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}

/** Parsed the way a browser parses an `href` (whitespace and control characters stripped). */
function isSafeUrl(url: string): boolean {
  const protocol = URL.parse(url, RELATIVE_BASE)?.protocol;
  return protocol !== undefined && SAFE_PROTOCOLS.has(protocol);
}

const titleAttribute = (title: string | null | undefined) =>
  title ? ` title="${escapeHtml(title)}"` : "";

/**
 * GitHub-flavoured Markdown with single line breaks kept (so pasted transcripts keep their lines).
 * Note bodies can come from Claude or pasted text, so raw HTML is shown as text, and links and
 * images are written here with fully escaped URLs, dropped unless they are http(s), mailto or
 * relative. Marked's own renderer leaves entities such as `&colon;` in URLs for the browser to
 * decode, which would let `javascript&colon;` through.
 */
const marked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: ({ text }) => escapeHtml(text),
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      if (!isSafeUrl(href)) return text;
      return `<a href="${escapeHtml(href)}"${titleAttribute(title)}>${text}</a>`;
    },
    image: ({ href, title, text }) => {
      if (!isSafeUrl(href)) return escapeHtml(text);
      return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${titleAttribute(title)}>`;
    },
  },
});

/** A note body as safe HTML, ready to insert unescaped into a page. */
export function renderMarkdown(source: string): string {
  return marked.parse(source, { async: false });
}
