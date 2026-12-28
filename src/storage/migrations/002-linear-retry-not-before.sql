-- Honour Linear's Retry-After (read-only integration rules in CLAUDE.md): do not refetch before this instant.
ALTER TABLE linear_refs ADD COLUMN retry_not_before TEXT;
