-- Linear issues on todos and the Unassigned inbox.
-- Replaces the project-level Linear references of 001.

ALTER TABLE projects ADD COLUMN is_inbox INTEGER NOT NULL DEFAULT 0 CHECK (is_inbox IN (0, 1));
CREATE UNIQUE INDEX idx_projects_single_inbox ON projects (is_inbox) WHERE is_inbox = 1;

-- An existing project named "Unassigned" (any case) becomes the inbox; otherwise insert one.
UPDATE projects SET is_inbox = 1, name = 'Unassigned' WHERE name_key = 'unassigned';
INSERT INTO projects (id, name, name_key, description, is_inbox, created_at, updated_at)
SELECT 'inbox', 'Unassigned', 'unassigned', NULL, 1,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE NOT EXISTS (SELECT 1 FROM projects WHERE is_inbox = 1);

CREATE TABLE todo_linear_issues (
  todo_id             TEXT PRIMARY KEY NOT NULL REFERENCES todos (id) ON DELETE CASCADE,
  identifier          TEXT NOT NULL UNIQUE,
  url                 TEXT NOT NULL,
  snapshot_json       TEXT,
  snapshot_fetched_at TEXT,
  last_error          TEXT,
  last_attempt_at     TEXT,
  retry_not_before    TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

-- Every identifier ever imported or attached; an import never brings these back.
CREATE TABLE linear_seen (
  identifier    TEXT PRIMARY KEY NOT NULL,
  first_seen_at TEXT NOT NULL
);

-- Small key/value bookkeeping (linear_import_* keys).
CREATE TABLE app_state (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

-- Data migration: the oldest reference of each issue becomes an open todo in its project, with the
-- issue attached. The todo reuses the reference's ID (both come from the same random generator).
INSERT INTO todos (id, project_id, title, details, done, priority, created_at, updated_at)
SELECT r.id,
       r.project_id,
       COALESCE(NULLIF(trim(substr(json_extract(r.snapshot_json, '$.title'), 1, 500)), ''),
                upper(r.linear_key)),
       r.description,
       0,
       'medium',
       r.created_at,
       r.updated_at
FROM linear_refs r
WHERE r.kind = 'issue'
  AND r.seq = (SELECT min(o.seq) FROM linear_refs o
               WHERE o.kind = 'issue' AND upper(o.linear_key) = upper(r.linear_key))
ORDER BY r.seq;

-- Old snapshots gain the fields LinearIssueSnapshot added; unknown values are null.
INSERT INTO todo_linear_issues (todo_id, identifier, url, snapshot_json, snapshot_fetched_at,
  last_error, last_attempt_at, retry_not_before, created_at, updated_at)
SELECT r.id,
       upper(r.linear_key),
       r.url,
       CASE WHEN r.snapshot_json IS NULL THEN NULL
            ELSE json_set(r.snapshot_json, '$.identifier', upper(r.linear_key), '$.url', r.url,
                          '$.stateType', NULL, '$.priority', NULL)
       END,
       r.snapshot_fetched_at,
       r.last_error,
       r.last_attempt_at,
       r.retry_not_before,
       r.created_at,
       r.updated_at
FROM linear_refs r
WHERE r.kind = 'issue'
  AND r.seq = (SELECT min(o.seq) FROM linear_refs o
               WHERE o.kind = 'issue' AND upper(o.linear_key) = upper(r.linear_key));

INSERT INTO linear_seen (identifier, first_seen_at)
SELECT upper(linear_key), min(created_at) FROM linear_refs WHERE kind = 'issue'
GROUP BY upper(linear_key);

DROP TABLE linear_refs;
