/**
 * The whole stylesheet, inlined into every page (CSP allows inline styles, not inline scripts).
 * Colours are custom properties with a dark set under `prefers-color-scheme: dark`; a project's
 * colours come from its `--hue` (see `views/project-colors.ts`).
 */
export const STYLES = `
:root {
  color-scheme: light dark;
  --bg: #f5f6f8; --surface: #ffffff; --surface-2: #f0f2f5; --sidebar: #fafbfc;
  --border: #e3e6eb; --border-strong: #cfd4dc;
  --text: #16191d; --muted: #6a7280;
  --accent: #4f46e5; --accent-text: #ffffff; --accent-soft: #eef0ff;
  --high: #c4312a; --high-soft: #fdecea;
  --medium: #9a5b06; --medium-soft: #fdf2d8;
  --low: #586170; --low-soft: #eceff3;
  --success: #198754; --danger: #c4312a;
  --chip-s: 70%; --chip-l: 94%; --chip-text-l: 30%; --dot-l: 52%;
  --radius: 10px;
  --shadow: 0 1px 2px rgb(16 24 40 / 5%), 0 1px 3px rgb(16 24 40 / 6%);
  --pop-shadow: 0 12px 32px rgb(16 24 40 / 16%);
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0e1013; --surface: #16191e; --surface-2: #1e2229; --sidebar: #121418;
    --border: #262b33; --border-strong: #363c47;
    --text: #e7e9ed; --muted: #9aa1ae;
    --accent: #8f91fb; --accent-text: #0e1013; --accent-soft: #24264a;
    --high: #ff7f76; --high-soft: #3b1815;
    --medium: #f1b44c; --medium-soft: #36290e;
    --low: #a6aebb; --low-soft: #252a32;
    --success: #47c98a; --danger: #ff7f76;
    --chip-s: 45%; --chip-l: 21%; --chip-text-l: 80%; --dot-l: 62%;
    --shadow: 0 1px 2px rgb(0 0 0 / 35%);
    --pop-shadow: 0 12px 32px rgb(0 0 0 / 55%);
  }
}
* { box-sizing: border-box; }
body {
  margin: 0; font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: var(--text); background: var(--bg); -webkit-font-smoothing: antialiased;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
h1 { font-size: 1.6rem; line-height: 1.25; margin: 0; letter-spacing: -0.015em; }
h2 { font-size: 1rem; margin: 0 0 0.75rem; }
h3 { font-size: 0.9rem; }
.muted { color: var(--muted); }
.error { color: var(--danger); }
p.error { background: var(--high-soft); padding: 0.45rem 0.7rem; border-radius: 8px; margin: 0.5rem 0; }
.text { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0.25rem 0; }
kbd {
  font: 600 0.72rem ui-monospace, monospace; padding: 0 0.35rem; border-radius: 4px;
  border: 1px solid var(--border-strong); color: var(--muted);
}

/* Shell */
.app {
  display: grid; grid-template-columns: 260px minmax(0, 1fr); min-height: 100vh;
  background: linear-gradient(to right, var(--sidebar) 259px, var(--border) 259px 260px, transparent 260px);
}
.sidebar {
  position: sticky; top: 0; align-self: start; height: 100vh; overflow-y: auto; display: flex; flex-direction: column;
  gap: 0.75rem; padding: 1rem 0.75rem; background: var(--sidebar); border-right: 1px solid var(--border);
}
.sidebar-nav { display: grid; gap: 1px; }
.brand { display: flex; align-items: center; gap: 0.55rem; padding: 0.2rem 0.5rem; font-weight: 700; font-size: 1rem; color: var(--text); }
.brand:hover { text-decoration: none; }
.brand-mark {
  width: 26px; height: 26px; border-radius: 7px; display: grid; place-items: center;
  background: var(--accent); color: var(--accent-text); font-size: 0.85rem;
}
.nav-item { display: flex; align-items: center; gap: 0.55rem; padding: 0.4rem 0.55rem; border-radius: 7px; color: var(--text); }
.nav-item:hover { background: var(--surface-2); text-decoration: none; }
.nav-item.is-active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.nav-icon { width: 9px; height: 9px; border-radius: 3px; border: 2px solid currentColor; flex: none; }
.nav-icon-inbox { border-radius: 2px; border-top-width: 1px; border-bottom-width: 4px; }
.nav-icon-snapshot { border-radius: 50%; }
.nav-name, .nav-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav-count { color: var(--muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; }
.nav-high {
  font-size: 0.72rem; font-weight: 700; color: var(--high); background: var(--high-soft);
  border-radius: 999px; padding: 0 0.45rem; font-variant-numeric: tabular-nums;
}
.nav-heading { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.07em; color: var(--muted); margin: 0.9rem 0.55rem 0.3rem; }
.nav-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 1px; }
.nav-empty { color: var(--muted); margin: 0 0.55rem; font-size: 0.85rem; }
.dot { width: 9px; height: 9px; border-radius: 50%; flex: none; background: hsl(var(--hue, 220) var(--chip-s) var(--dot-l)); }
.dot-lg { width: 14px; height: 14px; }
.new-project { margin-top: auto; padding-top: 0.5rem; border-top: 1px solid var(--border); }
.new-project > summary { padding: 0.45rem 0.55rem; border-radius: 7px; color: var(--muted); font-weight: 600; }
.new-project > summary:hover { background: var(--surface-2); color: var(--text); }
.new-project form { padding: 0 0.55rem; }
.content { padding: 1.75rem 2.25rem 4rem; max-width: 1200px; width: 100%; }

/* Controls */
button, .btn {
  font: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 0.35rem; line-height: 1.3;
  padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid var(--border-strong);
  background: var(--surface); color: var(--text); white-space: nowrap;
}
button:hover, .btn:hover { background: var(--surface-2); text-decoration: none; }
button[type="submit"] { background: var(--accent); border-color: var(--accent); color: var(--accent-text); font-weight: 600; }
button[type="submit"]:hover { background: var(--accent); filter: brightness(1.08); }
button:disabled, button:disabled:hover {
  cursor: not-allowed; opacity: 0.6; filter: none; background: var(--surface-2); border-color: var(--border-strong); color: var(--muted);
}
button.danger { color: var(--danger); }
button.danger:hover { background: var(--high-soft); border-color: var(--danger); }
input[type="text"], input[type="password"], input[type="date"], input[type="file"], textarea, select {
  font: inherit; color: var(--text); background: var(--surface); width: 100%;
  border: 1px solid var(--border-strong); border-radius: 8px; padding: 0.45rem 0.6rem;
}
textarea { resize: vertical; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
label { display: block; margin: 0.5rem 0; font-size: 0.8rem; font-weight: 600; color: var(--muted); }
label > input[type], label > textarea, label > select {
  display: block; margin-top: 0.25rem; font-size: 0.9rem; font-weight: 400; color: var(--text);
}
summary { cursor: pointer; list-style: none; user-select: none; }
summary::-webkit-details-marker { display: none; }

/* Page header */
.page-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; margin-bottom: 1.25rem; }
.subtitle { margin: 0.3rem 0 0; color: var(--muted); }
.breadcrumbs { margin: 0 0 0.35rem; font-size: 0.8rem; color: var(--muted); }
.title-row { display: flex; align-items: center; gap: 0.6rem; }
.page-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
.popover { position: relative; }
.popover > summary { display: inline-flex; padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid var(--border-strong); background: var(--surface); }
.popover > summary:hover { background: var(--surface-2); }
.popover > form {
  position: absolute; right: 0; top: calc(100% + 0.4rem); z-index: 10; width: min(420px, 90vw);
  padding: 0.9rem 1rem; background: var(--surface); border: 1px solid var(--border);
  border-radius: var(--radius); box-shadow: var(--pop-shadow);
}

/* Dashboard */
.filter { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 1rem; }
.chip {
  display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.28rem 0.7rem; border-radius: 999px;
  border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); font-size: 0.85rem;
}
.chip:hover { text-decoration: none; border-color: var(--accent); }
.chip.is-active { background: var(--accent); border-color: var(--accent); color: var(--accent-text); font-weight: 600; }
.chip-project.is-active {
  background: hsl(var(--hue) var(--chip-s) var(--chip-l)); color: hsl(var(--hue) var(--chip-s) var(--chip-text-l));
  border-color: hsl(var(--hue) var(--chip-s) var(--dot-l));
}
.chip-count { font-size: 0.75rem; opacity: 0.75; font-variant-numeric: tabular-nums; }
.quick-add {
  margin-bottom: 1.5rem; padding: 0.6rem; background: var(--surface);
  border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow);
}
#todos .quick-add { box-shadow: none; background: var(--surface-2); border-color: transparent; margin-bottom: 1rem; }
.quick-add-row { display: flex; gap: 0.5rem; align-items: center; }
.quick-add-row input[name="title"] { flex: 1; min-width: 10rem; }
.quick-add-row select { width: auto; max-width: 14rem; }
.add-details > summary { display: inline-block; font-size: 0.8rem; color: var(--muted); padding: 0.35rem 0.2rem 0; }
.add-details > summary:hover { color: var(--text); }
.add-details textarea { margin-top: 0.4rem; }
.todo-group { margin-bottom: 1.4rem; }
.group-title { display: flex; align-items: center; gap: 0.5rem; margin: 0 0 0.5rem; font-size: 0.85rem; }
.count {
  display: inline-block; min-width: 1.4rem; text-align: center; padding: 0 0.45rem; border-radius: 999px;
  background: var(--surface-2); color: var(--muted); font-size: 0.75rem; font-weight: 600; font-variant-numeric: tabular-nums;
}
.empty { color: var(--muted); text-align: center; padding: 1.25rem; }
.empty-state {
  padding: 2.5rem 1.5rem; text-align: center; background: var(--surface);
  border: 1px dashed var(--border-strong); border-radius: var(--radius);
}
.empty-state h2 { font-size: 1.15rem; }

/* Priority */
.pill {
  display: inline-flex; align-items: center; gap: 0.25rem; padding: 0.05rem 0.55rem; border-radius: 999px;
  font-size: 0.75rem; font-weight: 700; border: 1px solid transparent;
}
.pill-high { color: var(--high); background: var(--high-soft); }
.pill-medium { color: var(--medium); background: var(--medium-soft); }
.pill-low { color: var(--low); background: var(--low-soft); }
.priority-control { position: relative; display: inline-flex; }
.priority-control::after { content: "\\25BE"; position: absolute; right: 0.5rem; top: 50%; transform: translateY(-50%); font-size: 0.7rem; pointer-events: none; color: inherit; }
.priority-control.pill-high::after { color: var(--high); }
.priority-control.pill-medium::after { color: var(--medium); }
.priority-control.pill-low::after { color: var(--low); }
select.priority {
  appearance: none; -webkit-appearance: none; width: auto; cursor: pointer; padding: 0.12rem 1.4rem 0.12rem 0.6rem;
  border-radius: 999px; border: 1px solid transparent; font-size: 0.75rem; font-weight: 700; background: inherit; color: inherit;
}
select.priority:hover { border-color: currentColor; }

/* Todo rows */
.todo-list {
  list-style: none; margin: 0; padding: 0; overflow: hidden; background: var(--surface);
  border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow);
}
#todos .todo-list { box-shadow: none; }
.todo {
  position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0.2rem 0.75rem;
  align-items: start; padding: 0.65rem 0.85rem;
  border-bottom: 1px solid var(--border); border-left: 3px solid transparent;
}
.todo:last-child { border-bottom: none; }
.todo:hover { background: color-mix(in srgb, var(--surface-2) 55%, transparent); }
.priority-high { border-left-color: var(--high); }
.priority-medium { border-left-color: var(--medium); }
.priority-low { border-left-color: var(--border-strong); }
.todo.is-done { border-left-color: transparent; }
.todo-check {
  appearance: none; -webkit-appearance: none; width: 18px; height: 18px; margin: 0.15rem 0 0; cursor: pointer;
  display: grid; place-content: center; border: 2px solid var(--border-strong); border-radius: 50%; background: var(--surface);
}
.todo-check:hover { border-color: var(--success); }
.todo-check:checked { background: var(--success); border-color: var(--success); }
.todo-check:checked::after {
  content: ""; width: 4px; height: 8px; border: solid var(--surface); border-width: 0 2px 2px 0;
  transform: translate(0, -1px) rotate(45deg);
}
.todo-body { min-width: 0; }
.todo-title { font-weight: 500; overflow-wrap: anywhere; }
.todo.is-done .todo-title { text-decoration: line-through; color: var(--muted); font-weight: 400; }
.todo-body .text { color: var(--muted); font-size: 0.85rem; }
.dashboard .todo-body .text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.project-chip {
  display: inline-block; margin-left: 0.4rem; padding: 0 0.5rem; border-radius: 999px; vertical-align: 1px;
  font-size: 0.72rem; font-weight: 600; white-space: nowrap;
  background: hsl(var(--hue) var(--chip-s) var(--chip-l)); color: hsl(var(--hue) var(--chip-s) var(--chip-text-l));
}
.project-chip:hover { text-decoration: none; filter: brightness(0.97); }
.todo-edit { grid-column: 1 / -1; }
/* The edit panel's (empty) summary covers the whole row, so clicking the todo opens it; the row's
   own controls and links, and the open panel, sit above it. */
.todo-edit > summary { position: absolute; inset: 0; z-index: 1; }
.todo-edit > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.todo-check, .todo .priority-control, .todo-body a, .edit-panel { position: relative; z-index: 2; }
.edit-panel { padding: 0.35rem 0 0.2rem; }
.edit-panel .form-actions { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
.form-buttons { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.edit-row { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 0 0.75rem; }
.done-group { margin-top: 1rem; }
.done-group > summary {
  display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.3rem 0.5rem; border-radius: 7px;
  font-weight: 600; color: var(--muted);
}
.done-group > summary::before { content: "\\25B8"; display: inline-block; transition: transform 0.15s; }
.done-group[open] > summary::before { transform: rotate(90deg); }
.done-group > summary:hover { background: var(--surface-2); color: var(--text); }
.done-group > .todo-list, .done-group > p { margin-top: 0.5rem; }
.todo-summary { display: flex; flex-wrap: wrap; gap: 0.4rem; margin: 0 0 0.75rem; }

/* Linear */
.linear-issue {
  display: inline-flex; flex-wrap: wrap; align-items: center; gap: 0.15rem 0.4rem; margin-left: 0.4rem;
  max-width: 100%; vertical-align: 1px; font-size: 0.72rem;
}
.linear-chip {
  padding: 0 0.5rem; border-radius: 999px; border: 1px solid var(--border-strong); color: var(--muted);
  font-weight: 600; font-variant-numeric: tabular-nums; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
a.linear-chip:hover { color: var(--accent); border-color: var(--accent); text-decoration: none; }
.field-label { display: block; margin: 0.5rem 0 0.25rem; font-size: 0.8rem; font-weight: 600; color: var(--muted); }
/* The edit form's Linear issue: the link and "Edit" on one line; once opened, the URL field takes the next line. */
.linear-field { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.6rem; min-height: 2.25rem; }
.linear-link { display: inline-flex; align-items: center; gap: 0.35rem; min-width: 0; max-width: 100%; }
.linear-link > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.linear-link > .icon { flex: none; }
.linear-url-edit > summary { padding: 0.15rem 0.6rem; font-size: 0.8rem; }
.linear-url-edit[open] { flex-basis: 100%; }
.linear-url-edit[open] > summary { display: none; }
.linear-url-edit > label { margin: 0; }
.linear-state { color: var(--muted); font-style: italic; }
.linear-state.error { color: var(--danger); }
.linear-fetch { display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem 0.6rem; }
.linear-fetch form { margin: 0; }
.fetch-status { margin: 0; font-size: 0.8rem; color: var(--muted); }

/* Slack threads that need the owner (recorded by Claude over MCP) */
.slack-panel { margin-bottom: 1.5rem; }
.slack-header {
  display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between;
  gap: 0.25rem 1rem; margin-bottom: 0.5rem;
}
.slack-header .group-title { margin: 0; }
.slack-mark {
  display: inline-grid; place-content: center; width: 1.25rem; height: 1.25rem; border-radius: 5px;
  background: var(--accent-soft); color: var(--accent); font-weight: 800; font-size: 0.8rem;
}
.slack-panel > .empty { padding: 0.75rem; }
.fetch-status code { font-size: 0.9em; }
a.slack-title { color: var(--text); }
a.slack-title:hover { color: var(--accent); text-decoration: underline; }
.slack-meta { display: block; color: var(--muted); font-size: 0.78rem; }
select.slack-project { width: auto; max-width: 11rem; padding: 0.15rem 0.45rem; font-size: 0.75rem; }
#slack .todo-list { box-shadow: none; }
.col-side .slack-thread { grid-template-columns: auto minmax(0, 1fr); }
.col-side .slack-project { grid-column: 2; justify-self: start; }

/* Stale-data banner (live-updates-script.ts) */
.stale-banner {
  position: sticky; top: 0; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 0.75rem;
  margin: 0 0 1rem; padding: 0.55rem 0.8rem; border-radius: var(--radius);
  background: var(--accent-soft); border: 1px solid var(--accent); box-shadow: var(--shadow);
}

/* Settings page */
.settings-section {
  max-width: 640px; padding: 1rem 1.1rem; background: var(--surface);
  border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow);
}
.settings-section > p { margin: 0.5rem 0; }
.key-form { margin: 0.75rem 0; }
.key-form + button.danger { margin-bottom: 0.25rem; }

/* Project page */
.inbox { display: grid; gap: 1.25rem; max-width: 860px; }
.project-grid { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(0, 1fr); gap: 1.25rem; align-items: start; }
.col-side { display: grid; gap: 1.25rem; }
#todos, .col-side > section, .inbox > section {
  position: relative; padding: 1rem 1.1rem; background: var(--surface);
  border: 1px solid var(--border); border-radius: var(--radius); box-shadow: var(--shadow);
}
.col-side > section h2 { font-size: 0.95rem; }
.add-form > summary {
  position: absolute; top: 0.8rem; right: 0.9rem; padding: 0.15rem 0.55rem; border-radius: 6px;
  font-size: 0.8rem; font-weight: 600; color: var(--accent);
}
.add-form > summary:hover, .add-form[open] > summary { background: var(--accent-soft); }
.add-form > form { padding: 0.25rem 0 0.75rem; margin-bottom: 0.5rem; border-bottom: 1px solid var(--border); }
.plain-list { list-style: none; padding: 0; margin: 0; }
.plain-list > li { padding: 0.6rem 0; border-top: 1px solid var(--border); }
.plain-list > li:first-child { border-top: none; }
.plain-list > li > p.text { color: var(--muted); font-size: 0.85rem; }
.plain-list > li > details { display: inline-block; vertical-align: top; margin: 0.3rem 0.4rem 0 0; }
.plain-list > li > details[open] { display: block; }
.plain-list > li > details > summary, .plain-list > li > button {
  display: inline-flex; padding: 0.1rem 0.5rem; margin-top: 0.3rem; border-radius: 6px; font-size: 0.75rem;
  border: 1px solid var(--border); background: transparent; color: var(--muted);
}
.plain-list > li > details > summary { margin-top: 0; }
.plain-list > li > details > summary:hover { color: var(--text); background: var(--surface-2); }
.note-kind {
  display: inline-block; padding: 0 0.45rem; border-radius: 999px; font-size: 0.72rem; font-weight: 600;
  background: var(--surface-2); color: var(--muted);
}
.note-date { color: var(--muted); font-size: 0.8rem; font-variant-numeric: tabular-nums; margin-right: 0.35rem; }
.meeting-date, .link-url { color: var(--muted); font-size: 0.8rem; }
.link-url { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.note-body {
  padding: 1rem 1.2rem; margin: 1rem 0; background: var(--surface);
  border: 1px solid var(--border); border-radius: var(--radius);
}

/* Rendered Markdown (note bodies) */
.markdown { overflow-wrap: anywhere; }
.markdown > :first-child { margin-top: 0; }
.markdown > :last-child { margin-bottom: 0; }
.markdown p, .markdown ul, .markdown ol, .markdown pre, .markdown blockquote, .markdown table { margin: 0 0 0.75rem; }
.markdown h1, .markdown h2, .markdown h3, .markdown h4, .markdown h5, .markdown h6 { margin: 1.25rem 0 0.5rem; line-height: 1.3; }
.markdown h1 { font-size: 1.35rem; }
.markdown h2 { font-size: 1.15rem; }
.markdown h3 { font-size: 1rem; }
.markdown h4, .markdown h5, .markdown h6 { font-size: 0.9rem; }
.markdown ul, .markdown ol { padding-left: 1.5rem; }
.markdown li > ul, .markdown li > ol { margin: 0; }
.markdown li:has(> input[type="checkbox"]) { list-style: none; margin-left: -1.25rem; }
.markdown input[type="checkbox"] { margin: 0 0.4rem 0 0; vertical-align: middle; }
.markdown code { font: 0.85em ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--surface-2); padding: 0.1em 0.35em; border-radius: 4px; }
.markdown pre { background: var(--surface-2); padding: 0.75rem 1rem; border-radius: 8px; overflow-x: auto; }
.markdown pre code { background: none; padding: 0; overflow-wrap: normal; }
.markdown blockquote { padding-left: 0.9rem; margin-left: 0; border-left: 3px solid var(--border-strong); color: var(--muted); }
.markdown table { display: block; overflow-x: auto; border-collapse: collapse; }
.markdown th, .markdown td { border: 1px solid var(--border); padding: 0.3rem 0.6rem; text-align: left; }
.markdown th { background: var(--surface-2); }
.markdown hr { border: none; border-top: 1px solid var(--border); margin: 1rem 0; }
.markdown img { max-width: 100%; }

/* Motion */
.htmx-added { animation: appear 0.25s ease-out; }
@keyframes appear { from { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; transition: none !important; } }

/* Narrow screens */
@media (max-width: 1100px) { .project-grid { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 800px) {
  .app { grid-template-columns: minmax(0, 1fr); background: none; }
  .sidebar { position: static; height: auto; border-right: none; border-bottom: 1px solid var(--border); }
  .new-project { margin-top: 0; }
  .content { padding: 1.25rem 1rem 3rem; }
  .quick-add-row { flex-wrap: wrap; }
  .edit-row { grid-template-columns: minmax(0, 1fr); }
}
`;
