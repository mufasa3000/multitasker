-- Snapshots: summaries of what the owner worked on over a period, saved by Claude over MCP.
-- They span projects, so they belong to none. A snapshot is never edited, only deleted.

CREATE TABLE snapshots (
  seq          INTEGER PRIMARY KEY AUTOINCREMENT,
  id           TEXT NOT NULL UNIQUE,
  title        TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  period_start TEXT NOT NULL CHECK (period_start GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  period_end   TEXT NOT NULL CHECK (period_end GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  body         TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000000),
  created_at   TEXT NOT NULL,
  CHECK (period_start <= period_end)
);
CREATE INDEX idx_snapshots_period_end ON snapshots (period_end, seq);
