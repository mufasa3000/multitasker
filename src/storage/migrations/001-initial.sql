-- Multitasker initial schema.
-- Timestamps are ISO-8601 UTC strings; `seq` columns give stable creation order.

CREATE TABLE projects (
  id          TEXT PRIMARY KEY NOT NULL,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  name_key    TEXT NOT NULL UNIQUE,
  description TEXT CHECK (description IS NULL OR length(description) <= 5000),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE todos (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  id         TEXT NOT NULL UNIQUE,
  project_id TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  details    TEXT CHECK (details IS NULL OR length(details) <= 20000),
  done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_todos_project_done_seq ON todos (project_id, done, seq);

CREATE TABLE notes (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  id           TEXT NOT NULL UNIQUE,
  project_id   TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('note', 'transcript')),
  title        TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  body         TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000000),
  meeting_date TEXT CHECK (
    meeting_date IS NULL
    OR meeting_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
  ),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  CHECK (kind = 'transcript' OR meeting_date IS NULL)
);
CREATE INDEX idx_notes_project_seq ON notes (project_id, seq);

CREATE TABLE files (
  seq           INTEGER PRIMARY KEY AUTOINCREMENT,
  id            TEXT NOT NULL UNIQUE,
  project_id    TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  media_type    TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes    INTEGER NOT NULL CHECK (size_bytes >= 1),
  sha256        TEXT NOT NULL,
  description   TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  storage_key   TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_files_project_seq ON files (project_id, seq);

CREATE TABLE links (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT NOT NULL UNIQUE,
  project_id  TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  url         TEXT NOT NULL CHECK (length(url) <= 2000),
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 2000),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_links_project_seq ON links (project_id, seq);

CREATE TABLE linear_refs (
  seq                 INTEGER PRIMARY KEY AUTOINCREMENT,
  id                  TEXT NOT NULL UNIQUE,
  project_id          TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  kind                TEXT NOT NULL CHECK (kind IN ('issue', 'project')),
  url                 TEXT NOT NULL,
  linear_key          TEXT NOT NULL,
  description         TEXT CHECK (description IS NULL OR length(description) <= 2000),
  snapshot_json       TEXT,
  snapshot_fetched_at TEXT,
  last_error          TEXT,
  last_attempt_at     TEXT,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_linear_refs_unique ON linear_refs (project_id, kind, linear_key);
CREATE INDEX idx_linear_refs_project_seq ON linear_refs (project_id, seq);
