#!/bin/bash
# Runs the Slack part of the what-needs-my-attention skill headlessly (email is checked only
# when the skill is run by hand). Started by ~/Library/LaunchAgents/local.claude.slack-attention.plist.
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
cd "$HOME/.claude/slack-attention"

# The skill body (everything after the frontmatter) is the prompt, with `slack-only` as the
# only argument: email is skipped, and the Slack window starts an hour before the last check.
prompt="$(awk 'f>=2; /^---$/{f++}' "$HOME/.claude/skills/what-needs-my-attention/SKILL.md")"
prompt="${prompt//\$ARGUMENTS/slack-only}"

# Slack: read-only tools only. Multitasker: the Slack-thread tools plus the two lists used to file threads.
slack="mcp__plugin_slack_slack__"
allowed="${slack}slack_search_public_and_private,${slack}slack_read_thread,${slack}slack_read_channel"
allowed+=",${slack}slack_read_user_profile,${slack}slack_search_users"
allowed+=",mcp__multitasker__list_slack_threads,mcp__multitasker__save_slack_threads,mcp__multitasker__update_slack_thread"
allowed+=",mcp__multitasker__list_projects,mcp__multitasker__list_todos"

# Never write to Slack, even if a setting someday allows it.
denied=""
for t in send_message send_message_draft schedule_message add_reaction create_canvas update_canvas \
         create_conversation create_list update_list add_list_record update_list_record \
         add_list_comment update_list_comment get_file_upload_url complete_file_upload; do
  denied+="${denied:+,}${slack}slack_${t}"
done

echo "=== $(date '+%F %T') ==="
# Kill the run if it hangs for more than 15 minutes (macOS has no `timeout`).
perl -e 'alarm shift; exec @ARGV' 900 \
  claude -p "$prompt" --model sonnet --permission-mode default \
    --allowedTools "$allowed" --disallowedTools "$denied" \
  || echo "slack check failed (exit $?)"
