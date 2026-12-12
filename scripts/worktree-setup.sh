#!/usr/bin/env bash
# Make a fresh git worktree runnable: copy the untracked env files from the
# main checkout (git never carries them), install dependencies, and give the
# worktree its own test database: created, pointed at from its `.env`, migrated
# to this branch's schema and seeded, so its tests and its migrations cannot
# touch another worktree's or the main checkout's (`apps/api/scripts/worktree-db.ts`).
#
#   bun run worktree:setup
#
# Existing files are left alone, and a second run reuses the database and
# migrates whatever is new, so running it twice is harmless. The main checkout
# keeps its databases: nothing is created for it.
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

if [ "$main" != "$here" ] && [ -f "$here/apps/api/.env" ]; then
  (cd "$here/apps/api" && bun scripts/worktree-db.ts provision)
fi
