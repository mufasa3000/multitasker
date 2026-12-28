# Claude Code skills and scheduled jobs

Personal Claude Code skills that work with Multitasker, and two macOS launchd jobs that run them headlessly. Multitasker never connects to Slack or email itself: these skills have Claude read Slack (through Claude Code's Slack plugin) and Outlook (in Chrome), and record what they find over the Multitasker MCP server.

| Skill | What it does |
| --- | --- |
| `what-needs-my-attention` | Reads Slack DMs, @mentions and threads you are in, and saves the ones that need you as Slack threads in Multitasker; closes tracked threads you have since answered. Run by hand, it also reads the Outlook inbox list in Chrome (without opening any email) and adds a todo for each email that needs action. Read-only in Slack and email. |
| `sync-todos` | Two-way sync between your open Multitasker todos and a Slack List. |
| `standup-summary` | Sums up what you did since the last stand-up from Linear, git commits, pull requests and Slack messages you sent. |

## Install the skills

```sh
mkdir -p ~/.claude/skills
cp -R claude/skills/* ~/.claude/skills/
```

Then:

- **sync-todos:** create a Slack List with the columns named in `~/.claude/skills/sync-todos/SKILL.md`, and replace `<LIST_ID>` in that file with the list's ID (the `F…` part of its link).
- **standup-summary:** `gather-git.sh` looks for git checkouts in `STANDUP_REPOS_DIR` (default `~/code`) and searches pull requests in `STANDUP_GH_OWNER` (default: every owner). Export them in your shell profile to change them.

The skills need the Multitasker MCP server (see the main README), Claude Code's Slack plugin, and for email, Claude in Chrome. `standup-summary` also uses the claude.ai Linear connector and the `gh` CLI.

## Scheduled jobs (optional, macOS)

| Job | Runs | Every |
| --- | --- | --- |
| `slack-attention` | `what-needs-my-attention slack-only` | hour, Mon–Fri 07:00–18:59 |
| `todo-sync` | `sync-todos` | 30 minutes, Mon–Fri 07:00–18:59 |

Each `run.sh` passes the skill's body to `claude -p` with an allowlist of tools (Slack read tools and the Multitasker tools the skill needs; `slack-attention` also denies every Slack write tool). Install one, here `todo-sync`:

```sh
mkdir -p ~/.claude/todo-sync
cp claude/jobs/todo-sync/run.sh ~/.claude/todo-sync/run.sh
sed "s|/Users/YOU|$HOME|g" claude/jobs/todo-sync/local.claude.todo-sync.plist \
  > ~/Library/LaunchAgents/local.claude.todo-sync.plist
launchctl load ~/Library/LaunchAgents/local.claude.todo-sync.plist
```

Logs go to `~/Library/Logs/<job>.log`. Run a job now, outside work hours too, with `FORCE=1 bash ~/.claude/todo-sync/run.sh`.
