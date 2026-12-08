#!/usr/bin/env sh
# Install ccc-commit commit.template (and optionally the commit-msg hook) into the current Git repo.
# Usage:
#   sh setup.sh [--with-hook]

set -eu

WITH_HOOK=0
for ARG in "$@"; do
  case "$ARG" in
    --with-hook) WITH_HOOK=1 ;;
    -h|--help)
      echo "Usage: setup.sh [--with-hook]"
      exit 0
      ;;
    *)
      echo "setup.sh: unknown option: $ARG" >&2
      exit 2
      ;;
  esac
done

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [ -z "$REPO_ROOT" ]; then
  echo "Error: run this inside a Git repository." >&2
  exit 1
fi

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
SKILL_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"
TEMPLATE_SRC="$SKILL_DIR/assets/gitmessage.txt"

git -C "$REPO_ROOT" config commit.template "$TEMPLATE_SRC"
echo "Configured commit.template -> $TEMPLATE_SRC"

if [ "$WITH_HOOK" -eq 1 ]; then
  GIT_HOOKS_DIR="$(git -C "$REPO_ROOT" rev-parse --git-path hooks)"
  case "$GIT_HOOKS_DIR" in
    /* | ?:*) ;;
    *) GIT_HOOKS_DIR="$REPO_ROOT/$GIT_HOOKS_DIR" ;;
  esac

  RUNTIME_DIR="$GIT_HOOKS_DIR/ccc-commit"
  mkdir -p "$RUNTIME_DIR/shared"

  for FILE in cli.mjs rules.mjs diff-rules.mjs audit.mjs configure.mjs; do
    cp "$SCRIPT_DIR/$FILE" "$RUNTIME_DIR/$FILE"
  done
  for FILE in parser.mjs config.mjs; do
    cp "$SCRIPT_DIR/shared/$FILE" "$RUNTIME_DIR/shared/$FILE"
  done

  # Ensure LF line endings on commit-msg hook
  tr -d '\r' < "$SCRIPT_DIR/commit-msg" > "$GIT_HOOKS_DIR/commit-msg"
  chmod +x "$GIT_HOOKS_DIR/commit-msg"
  echo "Installed commit-msg hook -> $GIT_HOOKS_DIR/commit-msg"
fi
