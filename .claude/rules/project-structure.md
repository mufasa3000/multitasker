# Project Structure

- MVP layout: `src/domain/` (Project incl. the Unassigned inbox, Todo with its optional Linear issue, Note, Attachment, Link, Snapshot, SlackThread), `src/services/` (use cases), `src/storage/` (bun:sqlite + file store), `src/sources/linear/` (Linear reads, plus creating an issue), `src/mcp/` (stdio MCP server), `src/ui/` (Hono JSX + htmx), `src/config/`, `src/cli/` (`serve` and `mcp` entry points); `test/fixtures/` at the root. Phase 2 adds `src/sources/{slack,email}/`, `src/llm/`, `prompts/`.
- ✓ Within each layer, group by capability (`domain/todos/`, `mcp/tools/todos.ts`). ✗ No `utils/` or `helpers/` dumping grounds.
- ✓ `domain/` is pure: no SDK imports, no I/O. `domain/` and `services/` stay runtime-agnostic: Bun APIs (`bun:sqlite`, `Bun.serve`, `Bun.file`) appear only in `storage/`, the UI server bootstrap and `cli/`.
- ✓ The MCP server and the UI are thin adapters over the same services. ✗ No business logic in MCP tool handlers or HTTP routes.
- ✓ Entry points are thin: parse args, load config, wire dependencies, call one function. Importing a module has no side effects.
- ✓ Parse config and env once at startup with zod and fail fast. ✗ Don't read `process.env`/`Bun.env` outside `config/`.
- ✓ User data (database, uploaded files) lives in a configurable data directory outside the repo (default `~/.multitasker`). Uploads are stored under generated IDs; the original filename is metadata only. ✗ Never build a filesystem path from user input.
- ✗ No barrel `index.ts` re-exports. If aliases are needed, use `package.json` `"imports"` (`#src/*`).
- ✓ Secrets live in `.env` (gitignored) or the OS keychain; commit `.env.example`. ✗ Never commit tokens or real project content.
