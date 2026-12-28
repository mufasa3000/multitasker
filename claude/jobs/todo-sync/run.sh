#!/bin/bash
# Runs the sync-todos skill headlessly. Started by ~/Library/LaunchAgents/local.claude.todo-sync.plist.
set -euo pipefail

# Work hours only (Mon–Fri, 07:00–18:59). Set FORCE=1 to skip this check.
dow=$(date +%u)
hour=$((10#$(date +%H)))
if [[ "${FORCE:-0}" != 1 ]] && (( dow > 5 || hour < 7 || hour >= 19 )); then
  exit 0
fi

export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
# The claude.ai Slack connector (same mcp.slack.com URL, not signed in) otherwise
# shadows the signed-in Slack plugin server in headless runs.
export ENABLE_CLAUDEAI_MCP_SERVERS=false
cd "$HOME/.claude/todo-sync"

# The skill body (everything after the frontmatter) is the prompt.
prompt="$(awk 'f>=2; /^---$/{f++}' "$HOME/.claude/skills/sync-todos/SKILL.md")"

allowed="mcp__multitasker__list_todos,mcp__multitasker__add_todo,mcp__multitasker__update_todo"
allowed+=",mcp__plugin_slack_slack__slack_read_list,mcp__plugin_slack_slack__slack_add_list_record,mcp__plugin_slack_slack__slack_update_list_record"

echo "=== $(date '+%F %T') ==="
# Kill the run if it hangs for more than 10 minutes (macOS has no `timeout`).
perl -e 'alarm shift; exec @ARGV' 600 \
  claude -p "$prompt" --model sonnet --allowedTools "$allowed" \
  || echo "sync failed (exit $?)"
