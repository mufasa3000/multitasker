// Reads the Outlook web inbox list without opening any email. Run it with javascript_tool on
// https://outlook.office.com/mail/inbox. It scrolls the list, stores up to MAX_ROWS rows in
// window.__mail as "read state | date | sender | subject | preview", and returns the counts.
// Links in previews become [link]: the Chrome extension blocks results that contain query strings.
const MAX_ROWS = 100;
const DATE = /^(\S+ )?(\d{1,2}[:.]\d{2}( ?[AP]M)?|\d{1,2}[-/.]\d{1,2}([-/.]\d{2,4})?|\d{4}-\d{2}-\d{2})$/i;
const NOTICE =
  /\[?(Du får inte (ofta e-post|e-post ofta) från|You don't often get email from) \S+\.? (Läs om varför det här är viktigt|Learn why this is important)( på \[link\])? ?\]? ?/;
const clean = (s) => s.replace(/[\u200B-\u200F\u034F\u2060\uE000-\uF8FF\uFEFF]/g, '').trim();

function parse(row) {
  const lines = row.innerText.split('\n').map(clean).filter(Boolean);
  const d = lines.findIndex((s, i) => i >= 2 && DATE.test(s));
  if (d < 0) return null;
  let j = d - 1;
  let count = '';
  if (/^\(\d+\)$/.test(lines[j])) {
    count = ` ${lines[j]}`; // number of messages in the conversation
    j--;
  }
  const preview = lines
    .slice(d + 1)
    .join(' ')
    .replace(/\S*(https?:|www\.|[?=&])\S*/g, '[link]')
    .replace(NOTICE, '')
    .replace(/\s+/g, ' ')
    .slice(0, 240);
  const unread = /^(Olästa|Unread)\b/.test(row.getAttribute('aria-label') || '');
  return [unread ? 'unread' : 'read', lines[d], lines[j - 1], lines[j] + count, preview].join(' | ');
}

const seen = new Map();
let stale = 0;
while (seen.size < MAX_ROWS && stale < 5) {
  const list = document.querySelector('[role="listbox"]');
  if (!list) break;
  const rows = [...list.querySelectorAll('[role="option"]')];
  const before = seen.size;
  for (const row of rows) {
    const key = row.getAttribute('data-convid') || row.id;
    if (!seen.has(key)) seen.set(key, parse(row));
  }
  stale = seen.size === before ? stale + 1 : 0;
  rows.at(-1)?.scrollIntoView({ block: 'start' });
  await new Promise((resolve) => setTimeout(resolve, 700));
}
window.__mail = [...seen.values()].filter(Boolean).slice(0, MAX_ROWS);
({ rows: window.__mail.length, unparsed: [...seen.values()].filter((v) => v === null).length });
