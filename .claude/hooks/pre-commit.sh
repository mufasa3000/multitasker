#!/bin/sh
# PreToolUse (Bash): before Claude runs `git commit`, check staged files with Prettier and ESLint.
# Exit 2 blocks the commit and shows the reason to Claude. No-op (exit 0) for any other command,
# and until the tools are installed. Never downloads anything.
# Limitation: files staged by the same command (`git commit -a`, `git add . && git commit`) are not seen.

command -v jq >/dev/null 2>&1 || exit 0
cmd=$(jq -r '.tool_input.command // empty')
case "$cmd" in
  *"git commit"*) ;;
  *) exit 0 ;;
esac

root="$CLAUDE_PROJECT_DIR"
[ -n "$root" ] && cd "$root" || exit 0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
[ -n "$(git diff --cached --name-only --diff-filter=ACMR)" ] || exit 0

fail=0

prettier=node_modules/.bin/prettier
if [ -x "$prettier" ]; then
  out=$(git diff --cached --name-only -z --diff-filter=ACMR | xargs -0 "$prettier" --check --ignore-unknown 2>&1) || {
    printf 'Prettier check failed (run prettier --write):\n%s\n' "$out" | head -n 20 >&2
    fail=1
  }
fi

eslint=node_modules/.bin/eslint
if [ -x "$eslint" ] && ls eslint.config.* >/dev/null 2>&1; then
  staged_code=$(git diff --cached --name-only --diff-filter=ACMR -- '*.ts' '*.tsx' '*.mts' '*.cts' '*.js' '*.jsx' '*.mjs' '*.cjs')
  if [ -n "$staged_code" ]; then
    out=$(git diff --cached --name-only -z --diff-filter=ACMR -- '*.ts' '*.tsx' '*.mts' '*.cts' '*.js' '*.jsx' '*.mjs' '*.cjs' | xargs -0 "$eslint" --no-warn-ignored 2>&1) || {
      printf 'ESLint failed on staged files:\n%s\n' "$out" | head -n 40 >&2
      fail=1
    }
  fi
fi

[ "$fail" -eq 0 ] || exit 2
exit 0
