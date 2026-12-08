#!/usr/bin/env bash
# Make a fresh git worktree runnable: copy the untracked env files from the
# main checkout (git never carries them) and install dependencies.
#
#   bun run worktree:setup
#
# Existing files are left alone, so running it twice is harmless.
set -euo pipefail

main=$(git worktree list --porcelain | awk 'NR==1 { print $2 }')
here=$(git rev-parse --show-toplevel)

if [ "$main" != "$here" ]; then
  for f in apps/api/.env apps/web/.env.local; do
    if [ -f "$main/$f" ] && [ ! -e "$here/$f" ]; then
      cp "$main/$f" "$here/$f"
      echo "copied $f"
    fi
  done
fi

cd "$here"
bun install --frozen-lockfile
