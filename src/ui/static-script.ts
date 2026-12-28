/**
 * The app's only script besides htmx, served from `/static/app.js` (CSP `script-src 'self'`).
 * It keeps keyboard flow and context across htmx swaps:
 * - `details[data-remember-open]` that were open before a swap are reopened after it;
 * - an element marked `data-focus` in swapped content receives focus (htmx 2 ignores autofocus);
 * - opening a `details[data-focus-on-open]` focuses its first field (its summary hides when open);
 * - pressing "n" outside a text field focuses the add-todo field.
 */
export const APP_SCRIPT = `(() => {
  const opened = new Set();
  document.addEventListener("htmx:beforeSwap", () => {
    opened.clear();
    for (const el of document.querySelectorAll("details[data-remember-open][open]")) {
      if (el.id) opened.add(el.id);
    }
  });
  document.addEventListener("htmx:afterSettle", () => {
    for (const id of opened) document.getElementById(id)?.setAttribute("open", "");
    const target = document.querySelector("[data-focus]");
    if (target instanceof HTMLElement) {
      target.removeAttribute("data-focus");
      target.focus();
    }
  });
  // "toggle" doesn't bubble, so listen in the capture phase.
  document.addEventListener("toggle", (event) => {
    const el = event.target;
    if (el instanceof HTMLDetailsElement && el.open && el.matches("[data-focus-on-open]")) {
      el.querySelector("input, textarea, select")?.focus();
    }
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "n" || event.metaKey || event.ctrlKey || event.altKey) return;
    const active = document.activeElement;
    if (active && active.closest("input, textarea, select, [contenteditable]")) return;
    const field = document.querySelector("[data-quick-add]");
    if (field instanceof HTMLElement) {
      event.preventDefault();
      field.focus();
    }
  });
})();
`;
