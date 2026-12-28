#!/bin/sh
# PostToolUse (Edit|Write|MultiEdit): run ESLint --fix, then Prettier, on the file Claude just edited.
# No-op (exit 0) until jq, node_modules tools and configs exist. Never downloads anything.
# Exit 2 sends remaining ESLint errors back to Claude (the edit itself has already happened).

command -v jq >/dev/null 2>&1 || exit 0
input=$(cat)
file=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')
root="$CLAUDE_PROJECT_DIR"

[ -n "$root" ] && [ -f "$file" ] || exit 0
case "$file" in
  */node_modules/*|*/dist/*|*/coverage/*) exit 0 ;;
  "$root"/*) ;;
  *) exit 0 ;;
esac
cd "$root" || exit 0

rc=0
out=
case "$file" in
  *.ts|*.tsx|*.mts|*.cts|*.js|*.jsx|*.mjs|*.cjs)
    eslint=node_modules/.bin/eslint
    if [ -x "$eslint" ] && ls eslint.config.* >/dev/null 2>&1; then
      out=$("$eslint" --fix --no-warn-ignored "$file" 2>&1)
      rc=$?
    fi
    ;;
esac

prettier=node_modules/.bin/prettier
if [ -x "$prettier" ]; then
  "$prettier" --write --ignore-unknown "$file" >/dev/null 2>&1
fi

# ESLint exit 1 = lint errors remain; exit 2 = config error/crash (ignored so setup issues don't nag).
if [ "$rc" -eq 1 ]; then
  printf 'ESLint errors remain in %s:\n%s\n' "$file" "$out" | head -n 40 >&2
  exit 2
fi
exit 0
