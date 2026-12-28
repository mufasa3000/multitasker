#!/bin/bash
# Usage: gather-git.sh [YYYY-MM-DD | <days>]
# Prints the stand-up window, then the user's commits (all repos under STANDUP_REPOS_DIR, all branches)
# and their pull requests: authored, and reviewed (review submitted inside the window).
# STANDUP_REPOS_DIR: folder holding your git checkouts (default ~/code).
# STANDUP_GH_OWNER: limit pull requests to one GitHub org or user (default: all owners).
# Default window: since the previous workday (Friday on Mondays).
set -uo pipefail

arg="${1:-}"
if [[ "$arg" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
  since="$arg"
elif [[ "$arg" =~ ^[0-9]+$ ]]; then
  since=$(date -v-"${arg}"d +%F)
elif [[ "$(date +%u)" == 1 ]]; then
  since=$(date -v-3d +%F)
else
  since=$(date -v-1d +%F)
fi
echo "WINDOW_SINCE=$since ($(date -j -f %F "$since" +%A))"

repos_dir="${STANDUP_REPOS_DIR:-$HOME/code}"
owner="${STANDUP_GH_OWNER:-}"
owner_flag="${owner:+--owner=$owner}"

email=$(git config --global user.email)
echo
echo "# Commits"
for d in "$repos_dir"/*/; do
  [ -d "$d/.git" ] || continue
  # Rebased branches repeat a commit under a new hash: keep the first per subject.
  out=$(git -C "$d" log --all --no-merges --author="$email" --since="$since 00:00" \
      --date=format:'%a %H:%M' --pretty='%ad%x09%s%x09%D' 2>/dev/null |
    awk -F'\t' '!seen[$2]++ { print $1 "  " $2 ($3 != "" ? "  (" $3 ")" : "") }')
  [ -n "$out" ] && printf '\n## %s\n%s\n' "$(basename "$d")" "$out"
done

login=$(gh api user --jq .login 2>/dev/null) || { echo; echo "# GitHub: gh not authenticated, skipped"; exit 0; }

echo
echo "# PRs authored (${owner:-all owners}, updated since $since)"
gh search prs $owner_flag --author=@me --updated=">=$since" --limit 30 \
  --json repository,number,title,state,isDraft,url \
  --jq '.[] | "\(.repository.name)#\(.number) [\(.state)\(if .isDraft then ", draft" else "" end)] \(.title)  \(.url)"'

echo
echo "# PRs reviewed (${owner:-all owners}, review submitted since $since)"
gh search prs $owner_flag --reviewed-by=@me --updated=">=$since" --limit 30 \
  --json repository,number,title,state,author,url \
  --jq ".[] | select(.author.login != \"$login\") | [.repository.nameWithOwner, (.number|tostring), .state, .author.login, .title, .url] | @tsv" |
while IFS=$'\t' read -r repo num state author title url; do
  n=$(gh api "repos/$repo/pulls/$num/reviews?per_page=100" \
    --jq "[.[] | select(.user.login == \"$login\" and .submitted_at >= \"$since\")] | length" 2>/dev/null)
  if [ "${n:-0}" -gt 0 ]; then
    echo "${repo#*/}#$num [$state] $title — by @$author  $url"
  fi
done
exit 0
