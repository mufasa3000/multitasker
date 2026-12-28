# Multitasker

A personal, single-user tracker for work projects that run in parallel. Each project keeps its todo list together with notes, pasted meeting transcripts, uploaded files and important links, and any todo can carry a Linear issue. Files and links carry descriptions, so a model can judge what they are relevant for. Your open Linear issues arrive as todos in an "Unassigned" inbox until you move them to a project. Slack threads that need you show on the dashboard once Claude has checked Slack for you.

There are two ways in, both backed by the same SQLite database and data directory:

- a local web app on `http://127.0.0.1:4310` (Hono and htmx, loopback only), and
- a stdio MCP server that Claude Code and Claude Desktop start, so Claude can read project context and keep todos and notes up to date.

Both can run at the same time. When Claude changes something through MCP, an open page shows an "out of date" banner within a few seconds; click Refresh to load the changes (the page never reloads by itself, so nothing you're typing is lost). The Linear integration only reads, with one exception: you can create a Linear issue from a todo in the web app.

## All workflows

What you can do with Claude once the [MCP server](#connect-claude-code) and the [skills](claude/README.md) are installed:

- **What needs my attention** (`/what-needs-my-attention`): checks your Slack DMs, @mentions and threads, and puts the ones waiting on you on the dashboard. Run by hand, it also turns Outlook emails that need action into todos. Its optional job runs it hourly on weekdays, Slack only.
- **Sync todos with Slack** (`/sync-todos`): keeps your open todos and a Slack List in step, both ways. Its optional job runs it every 30 minutes on weekdays.
- **Stand-up summary** (`/standup-summary`): what you did since the last stand-up, from Linear, git commits, pull requests and your Slack messages.
- **What's on my plate**: ask for your todos across projects, or for background on a project from its notes, files and links.
- **Keep it up to date**: ask Claude to add, re-prioritise, tick off or move todos, or to save meeting notes and transcripts to a project.
- **Snapshots**: ask Claude to save a summary of what you worked on over a period; it links to the saved snapshot in the web app.

## Using the web app

- **Dashboard** (`/`): every todo on every project, grouped by priority (High, Medium, Low) with counts at the top and completed todos in a collapsed Done section. Above them, "Needs you in Slack" lists the Slack threads that need you (see [Slack threads](#slack-threads)). Click project chips to filter to one or more projects; the filter is in the URL (`/?project=<id>&project=<id>`), so it can be bookmarked. Add todos to any project from the bar above the list.
- **Priority**: every todo is low, medium or high (new todos default to medium). Change it with the pill on each row; lists re-order immediately.
- **Sidebar**: "Unassigned" pinned under Dashboard, then every project, each with its open count and, in red, its open high-priority count. "+ New project" is at the bottom.
- **Moving todos**: the "Project" select in a todo's edit form moves it to another project, for example out of Unassigned.
- **Notes and transcripts** are written in GitHub-flavoured Markdown (headings, lists, task lists, tables, code, links). Single line breaks are kept, so a pasted transcript reads as it was pasted. Raw HTML is shown as text, and only http(s), mailto and relative links are clickable.
- **Settings** (bottom of the sidebar): add, replace or remove the Linear API key.
- **Keyboard**: press <kbd>n</kbd> anywhere outside a text field to jump to the add-todo field.
- Colours follow your system's light or dark appearance.

## Linear issues on todos

Linear is optional (it needs a [Linear API key](#linear-api-key)). Multitasker never edits, deletes or comments on anything in Linear. The only thing it ever creates is an issue, when you click "Create Linear issue" on a todo; Claude can't.

- **Attach an issue to a todo**: paste the issue's URL (`https://linear.app/<workspace>/issue/ABC-123/…`) into "Linear issue URL" in the todo's edit form. The todo then shows `ABC-123 · status · assignee`, linked to the issue, and its edit form shows the issue as a link (`ABC-123 · title`). Choose **Edit** next to the link to paste another URL, which replaces the issue, or to clear the field, which detaches it. A todo has at most one issue and an issue belongs to at most one todo. Linear project URLs are rejected.
- **Create a Linear issue from a todo**: "Create Linear issue" in the todo's edit form saves the form, then creates an issue from the todo's title, details (as the description) and priority (high, medium and low become High, Medium and Low). The issue goes to the team chosen in **Settings → New issues**, is assigned to you (the key's user), set to the team's first unstarted state (e.g. Todo) and added to the team's current cycle, then attached to the todo. If the team has no current cycle, nothing is created and the form says so. The button shows only while the todo has no issue, and needs a key with the Create issues permission.
- **Unassigned inbox**: a built-in project, "Unassigned", holds todos that don't belong to a project yet. It is pinned under Dashboard in the sidebar and listed first everywhere projects are listed, and it can't be renamed or deleted.
- **Fetch my Linear issues**: this button, on the dashboard and the Unassigned page, imports every open issue assigned to you (the key's user) as a todo in Unassigned, with the issue attached. Completed and canceled issues are skipped. The dashboard and project pages also fetch automatically when they load, at most once every 5 minutes (`MULTITASKER_LINEAR_CACHE_MINUTES`); the button fetches right away. An issue is imported only once: after an issue has been imported or attached, it is never imported again, even if you delete its todo.
- **Priority**: Linear's Urgent and High become high, Medium becomes medium, and Low becomes low. Issues without a priority become medium.
- **Done in Linear**: when an attached issue is completed or canceled in Linear, its todo is ticked off at the next refresh. This happens only when the issue changes state, so a todo you untick afterwards stays unticked.
- **Freshness**: issue details are cached for `MULTITASKER_LINEAR_CACHE_MINUTES`, and pages never wait for Linear. If Linear is slow or unreachable, a todo shows the issue's last values marked stale with the reason, or "couldn't load" with the reason if the issue never loaded. Without a key, the button is disabled with a link to Settings, and attached issues show "Linear not configured".
- **Claude** sees each todo's issue (identifier, link, title, status, assignee and freshness) through `get_project_overview` and `list_todos`, and can move todos out of Unassigned with `update_todo`. It can't attach, detach, import or create issues.
- **Upgrading**: earlier versions linked Linear issues and projects to a project instead. On first start, each linked issue becomes an open, medium-priority todo in that project with the issue attached, titled after the issue and with the link's description as details. Links to Linear projects are removed. A project you had already named "Unassigned" becomes the inbox.

## Slack threads

Multitasker never connects to Slack. Claude reads Slack with Claude Code's Slack plugin, decides what needs you, and records it here over MCP. The `/what-needs-my-attention` skill (in [`claude/skills/`](claude/README.md); install it into `~/.claude/skills/`) does a whole check: it searches your DMs, @mentions and the threads you are in since the last check, reads each conversation, and saves what needs you. It only reads Slack; it never posts, reacts or marks anything. Run by hand, it also reads your Outlook inbox in Chrome (the list and previews only, without opening any email) and adds a todo in Unassigned for each email that needs action, naming the email as its source; `slack-only` skips that part.

- **Needs you in Slack** (dashboard): the open threads, high and medium priority first, low priority collapsed, each with the channel, the time of the latest message and Claude's summary of what is asked. The title opens the message in Slack. The panel shows when Slack was last checked, so you can tell when it's out of date. It follows the dashboard's project filter.
- **Handled**: tick a thread when you have dealt with it. It stays handled unless a later check finds newer messages in it, which reopens it. Claude also ticks threads you have since answered in Slack. A thread you only promised to look at ("I'll check") still counts as needing you.
- **Filing under projects**: new threads land in Unassigned unless Claude is sure which project they belong to. The "Project" select on each thread files it elsewhere, and a later check never moves it back. A project page lists its threads (handled ones collapsed), and Claude sees them in `get_project_overview`. Deleting a project deletes its threads.
- **Claude** records a check with `save_slack_threads` (one call per check; threads are identified by Slack channel and thread, so a re-check updates them), reads them with `list_slack_threads`, and ticks or files one with `update_slack_thread`. Permalinks must point into `slack.com`.

## Requirements

- macOS with [Bun](https://bun.sh) **1.4.5** (pinned in `package.json` as `packageManager`). The examples below use the Homebrew path `/opt/homebrew/bin/bun`; run `which bun` to find yours.

## Install

```sh
bun install --frozen-lockfile
cp .env.example .env   # optional: every setting has a default
```

## Configuration

All settings are environment variables and all are optional. `bun run serve` reads them from the environment and from `.env` in the repository. Both entry points must be started with the repository as working directory (`bun run serve`, `bun run mcp` or `bun --cwd <repo> <entry>`). They exit with an error in any other directory, so a `.env` in the launch directory is never read. For the MCP server, see [How the MCP server finds its configuration](#how-the-mcp-server-finds-its-configuration).

| Variable                           | Default          | Meaning                                                                                                                                                                          |
| ---------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MULTITASKER_DATA_DIR`             | `~/.multitasker` | Where the database (`multitasker.db`) and uploaded files (`files/`) live. Created if missing. Must be an absolute path or start with `~` (expanded), and outside the repository. |
| `MULTITASKER_PORT`                 | `4310`           | Web app port. The app binds to `127.0.0.1` only.                                                                                                                                 |
| `LINEAR_API_KEY`                   | _(empty)_        | Read-only Linear API key. Usually left empty: add the key in Settings instead. When set, it is used instead of the key saved there, and Settings can't change it.                |
| `MULTITASKER_UPLOAD_LIMIT_MB`      | `25`             | Maximum upload size, in MB.                                                                                                                                                      |
| `MULTITASKER_LINEAR_CACHE_MINUTES` | `5`              | How long fetched Linear issue details count as fresh, and the minimum time between automatic fetches of your issues.                                                             |
| `MULTITASKER_MCP_TEXT_LIMIT_CHARS` | `50000`          | Maximum characters of text one MCP tool result returns.                                                                                                                          |
| `MULTITASKER_MCP_IMAGE_LIMIT_MB`   | `5`              | Maximum image size, in MB, that MCP returns inline.                                                                                                                              |

An invalid value (for example a non-numeric port) stops either entry point at startup with a message naming the setting.

## Run

```sh
bun run serve
```

Then open http://127.0.0.1:4310. The startup line shows the URL and whether Linear is configured. The key itself is never printed.

**Add it to the Dock**: with the app open in Chrome, choose ⋮ → Cast, save, and share → Install page as app, then right-click its Dock icon and choose Options → Keep in Dock. In Safari, choose File → Add to Dock. Either way it opens in its own window with the app icon. The icons are rendered from `src/ui/assets/icon.svg`; after editing it, run `scripts/render-icons.sh` (macOS) to render them again.

## Checks

```sh
bun run check                                    # tsc --noEmit, ESLint, Prettier check, bun test
bun test path/to/file.test.ts                    # one test file
bun test path/to/file.test.ts -t "<test name>"   # tests whose name matches
```

`bun run format` applies Prettier.

## Connect Claude Code

Register the MCP server once, for every project (`--scope user`). Replace `/ABSOLUTE/PATH/TO/multitasker` with the repository path:

```sh
claude mcp add multitasker --scope user \
  -e MULTITASKER_DATA_DIR=/Users/<you>/.multitasker \
  -- /opt/homebrew/bin/bun --cwd /ABSOLUTE/PATH/TO/multitasker /ABSOLUTE/PATH/TO/multitasker/src/cli/mcp.ts
```

- Put the server name before the `-e` flags. Everything after `--` is the command Claude runs.
- The server uses the Linear API key saved in Settings. Add `-e LINEAR_API_KEY=…` only to give it a different key; that key then wins.
- Check the result with `claude mcp get multitasker`, or with `/mcp` inside a session.
- Ask Claude to "list my Multitasker projects". It should show the same projects as the web app.

## Connect Claude Desktop

Add an entry to `~/Library/Application Support/Claude/claude_desktop_config.json` (Settings → Developer → Edit Config), then restart Claude Desktop:

```json
{
  "mcpServers": {
    "multitasker": {
      "command": "/opt/homebrew/bin/bun",
      "args": [
        "--cwd",
        "/ABSOLUTE/PATH/TO/multitasker",
        "/ABSOLUTE/PATH/TO/multitasker/src/cli/mcp.ts"
      ],
      "env": {
        "MULTITASKER_DATA_DIR": "/Users/<you>/.multitasker"
      }
    }
  }
}
```

Use absolute paths everywhere. Claude Desktop does not run a shell, so `~` and `$HOME` are not expanded in `command` or `args`. The server logs to stderr: `~/Library/Logs/Claude/mcp-server-multitasker.log`.

## How the MCP server finds its configuration

Claude starts the MCP server in whatever directory the session is in, so the launch command must not depend on that directory. The command above uses `bun --cwd <repo>` because of how Bun 1.4.5 behaves. `test/cross-process.test.ts` checks this behaviour:

- **Bun loads `.env` automatically from the process's working directory.** A `.env` in whatever repository you happen to be working in would configure Multitasker, so both entry points refuse to start unless the working directory is the repository root. Without `--cwd` the server exits with `Multitasker must be started with the repository as working directory: bun --cwd <repo> <entry>`.
- **`--cwd <repo>` switches that directory to the repository.** Bun then reads the repository's `.env`, the same file `bun run serve` uses, and never the launch directory's `.env`.
- **Explicit `env` values always win over `.env` values.** Variables you leave out of the `env` block come from the repository's `.env`, or from the defaults.

The startup line on stderr confirms the result, for example `multitasker MCP server started on stdio (data dir: /Users/you/.multitasker; Linear: configured in the web app)`.

There are two alternatives:

- To use only the `env` block, add `--no-env-file` before `--cwd`.
- `--env-file=/abs/path/.env` loads exactly that file and nothing else. A missing file is silently ignored.

## Linear API key

Multitasker reads from Linear and creates an issue only when you click "Create Linear issue" on a todo. Give it a key that can do just that:

1. In Linear, open **Settings → Account → Security & access → Personal API keys** and create a new key.
2. Under permissions, choose **Read** and **Create issues** only. Do not grant Write, Admin or Create comments. Leave out Create issues if you never create issues from todos. Optionally, restrict the key to the teams whose issues you will attach, import or create.
3. In the web app, open **Settings** (bottom of the sidebar), paste the key and choose **Save key**. Multitasker fetches your issues right away, so the page shows whether Linear accepted the key.
4. Under **New issues** on the same page, choose the team new issues go to and choose **Save team**.

The key is stored in the macOS keychain (service `multitasker`, one entry per data directory), not in the data directory or the repository. Saving, replacing or removing it takes effect in the web app at once. The MCP server reads it when Claude starts the server, so restart the server after a change (`/mcp` in Claude Code, or restart Claude Desktop). If macOS asks whether `bun` may use the keychain entry, for example after a Bun upgrade, choose **Always Allow**.

`LINEAR_API_KEY` (in `.env` or an MCP `env` block) still works and wins over the saved key. While it is set, Settings shows that the key comes from the environment and can't change it.

"Fetch my Linear issues" imports the open issues assigned to the key's user, and "Create Linear issue" assigns new issues to that user, so create the key under your own account. The key is never logged, shown in the web app or returned over MCP. See [Linear issues on todos](#linear-issues-on-todos) for caching and stale data.

## Data

Everything except the Linear API key (which is in the keychain) lives in `MULTITASKER_DATA_DIR`: the SQLite database (WAL mode, so `multitasker.db-wal` and `-shm` files sit next to it) and uploaded files under generated names in `files/`. Nothing is stored in the repository: a data directory that is relative, or equal to or inside the repository, is rejected at startup (`MULTITASKER_DATA_DIR must be an absolute path or start with ~` / `must be outside the repository`). To back up, copy the directory while neither process is running.
