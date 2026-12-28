# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

Implemented: web app, MCP server, Markdown notes and transcripts (rendered by `src/ui/markdown.ts`), files and links; todo priority, the cross-project dashboard at `/` with project filters and the `list_todos` MCP tool; one Linear issue per todo, the built-in "Unassigned" inbox, moving todos between projects, importing the owner's open assigned Linear issues into the inbox (a button plus an automatic fetch at most every 5 minutes), ticking a todo off when its issue is completed or canceled in Linear, a Settings page to save the Linear API key in the OS keychain, and creating a Linear issue from a todo (in the team chosen in Settings, assigned to the owner, in the team's current cycle); Slack threads that need the owner, recorded by Claude over MCP (the `/what-needs-my-attention` skill, kept in `claude/skills/` and installed into `~/.claude/skills/`, reads Slack through Claude Code's Slack plugin; run by hand, it also reads the Outlook inbox in Chrome and adds todos for emails that need action), shown on the dashboard and filed under projects. Setup, configuration and how to connect Claude Code and Claude Desktop are in `README.md`.

## How to build features

This is an MVP. Build every feature with:

- **Isolation of concerns:** each module has one job; a feature's logic lives in one place, behind a small interface.
- **Orthogonality:** changing one feature must not ripple into unrelated ones; avoid shared state and hidden coupling between features.
- **Limited complexity:** the simplest design that meets the need. No speculative generality, extra layers, options or configuration until something actually requires them.
- **Minimal tests:** cover the core behaviour and the risky edges of what you build. Don't add exhaustive or redundant tests.

## What Multitasker is

A personal, single-user work-project tracker. Each project centres on a todo list, plus notes, pasted meeting transcripts, uploaded files and important links. Any todo can carry one Linear issue, and the owner's open Linear issues arrive as todos in a built-in "Unassigned" inbox until they are moved to a project. Files and links carry descriptions so a model can judge relevance. Claude talks to it through an MCP server. Slack threads that need the owner are recorded by Claude, which reads Slack itself; Multitasker never connects to Slack. Reading email is a later phase.

## Principles

1. **Read-only by design, with one owner-triggered exception.** The AI never sends, replies to, edits, deletes, reacts to, comments on or otherwise changes anything in email, Slack or Linear. The one write Multitasker makes anywhere is creating a Linear issue from a todo, and only when the owner clicks "Create Linear issue" in the web app; it is never offered over MCP. Integrations ask only for the narrowest access the source allows: read-only, plus Linear's Create issues permission for that one action.
2. **Every claim is cited.** Every summary, update or status change links back to the specific source item it came from (note, file, link, Linear issue, email or Slack message).
3. **Claims stay within the sources.** The AI states only what the cited sources support. When it isn't sure which project something belongs to, or what it means, it says so instead of guessing.
4. **Nothing slips through silently.** An item relevant to a tracked project is never dropped without a trace. If the AI isn't sure something matters, it shows it with lower priority instead of discarding it.
5. **Signal over volume.** Updates are short, grouped by project, and start with what needs the owner's attention. Lower-priority items are collapsed so updates stay readable.

## Commands

Runtime and package manager is **Bun 1.4.5** (not Node/npm).

- `bun install --frozen-lockfile`: install dependencies.
- `bun run serve`: web app on http://127.0.0.1:4310.
- `bun run mcp`: stdio MCP server. Claude launches it as `bun --cwd <repo> <repo>/src/cli/mcp.ts` with an `env` block; see README.
- `bun run check`: `tsc --noEmit`, ESLint, Prettier check and `bun test`. It must pass before every commit.
- `bun test path/to/file.test.ts`: one test file. Add `-t "<name>"` for the tests whose name matches.
- `bun run format`: Prettier write.

## Architecture

- Two entry points share one SQLite database and data directory (default `~/.multitasker`): `serve` (Hono web app on `127.0.0.1`) and `mcp` (stdio MCP server launched by Claude Code/Desktop, which only supports stdio for local servers).
- `src/domain/` is pure; `src/services/` holds use cases; the MCP server (`src/mcp/`) and the UI (`src/ui/`) are thin adapters over the same services. Bun-specific APIs stay in `storage/`, the UI server bootstrap and `cli/`.
- Storage: `bun:sqlite`, plain SQL, busy timeout set before WAL, `BEGIN IMMEDIATE` for writes, so the two processes can write concurrently.
- UI: server-rendered Hono JSX + htmx; Host/Origin checks on requests (DNS rebinding and CSRF protection for an unauthenticated localhost app).
- Linear: `@linear/sdk` only inside `src/sources/linear/` (`reader.ts`, `writer.ts`, `errors.ts`), API key with Read and Create issues permissions only, and a guard test that fails if the module gains another operation. The reader has exactly three reads, `getIssue`, `listMyOpenIssues` and `listMyTeams`; the writer has exactly one write, `createMyIssue`, which calls only the SDK's `createIssue`. Only `linearCreate.createIssue` (`src/services/linear-create.ts`) uses the writer, reached only from the web app's `POST /todos/:id/create-linear-issue`; the guard test fails if `src/mcp/` references it. Issues attach to todos, one per todo and each on at most one todo. `src/services/linear-sync.ts` imports open assigned issues into the inbox (at most once per cache window, never an identifier already in `linear_seen`), refreshes attached issues (5-minute cache, visible stale state) and ticks a todo when its issue moves into completed or canceled. Only `todos.attachIssue`, `linearSync.sync` and `linearCreate` (`listTeams`, `chooseTeam`, `createIssue`; the Settings page lists teams) call Linear; everything else reads the cache. The key comes from `LINEAR_API_KEY` or, when that is unset, from the OS keychain (`src/storage/linear-key-store.ts`, `Bun.secrets`, one entry per data directory), where the Settings page saves it; `src/services/linear-key.ts` swaps the reader and writer when the key changes, so services take them as getters. Tests use the in-memory store in `test/fake-linear.ts`, never the keychain.
- Slack: Multitasker has no Slack connector and no Slack credentials. Claude reads Slack (read-only, through Claude Code's Slack plugin) and reports a check with the `save_slack_threads` MCP tool; `src/services/slack-threads.ts` upserts each thread by channel ID and root ts, records the check time in `app_state`, and reopens a done thread only when the report's `latest_ts` is newer than the stored one. Threads belong to a project (new ones to the inbox unless the report names one; a tracked thread's project never changes on a report) and are deleted with it. Permalinks must be https links into `slack.com`.
- MCP tools use progressive disclosure: list/overview tools return IDs, titles and descriptions; get tools return full content. The server sends short instructions on when and how to use Multitasker (`SERVER_INSTRUCTIONS` in `src/mcp/server.ts`); keep them in step with the tools. stdio transport — never write to stdout except protocol messages.

## Where the rules live

- `.claude/rules/*.md` — per-topic coding rules; most are path-scoped and load only when matching files are touched.
- `docs/git-convention.md` — branches `NNN-slug`, Conventional Commits.
- `claude/` — the Claude Code skills that feed Multitasker (Slack, email, todo sync, stand-up) and the launchd jobs that run them; see `claude/README.md`.
- `.claude/hooks/` — post-edit ESLint/Prettier and pre-commit checks; both no-op until `node_modules` exists.
