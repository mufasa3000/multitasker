-- Slack threads that need the owner's attention, recorded by Claude over MCP after it reads Slack.
-- Multitasker never calls Slack itself. A thread is identified by its channel and root message ts,
-- so reporting it again updates it. Like todos, every thread is in a project; new ones start in
-- the Unassigned inbox.

CREATE TABLE slack_threads (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  id           TEXT NOT NULL UNIQUE,
  project_id   TEXT NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  channel_id   TEXT NOT NULL,
  thread_ts    TEXT NOT NULL,
  latest_ts    TEXT NOT NULL,
  channel_name TEXT NOT NULL CHECK (length(channel_name) BETWEEN 1 AND 200),
  permalink    TEXT NOT NULL CHECK (length(permalink) BETWEEN 1 AND 2000),
  title        TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  summary      TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 2000),
  priority     TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (channel_id, thread_ts)
);
CREATE INDEX idx_slack_threads_project_done ON slack_threads (project_id, done);
