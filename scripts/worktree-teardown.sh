#!/usr/bin/env bash
# Remove a git worktree made for an agent or a ticket: stop the processes still
# running inside it (a `next dev` or an API it started), remove it, then drop
# the test database and empty the Redis index `worktree:setup` gave it.
#
#   bun run worktree:teardown <path>
#
# The counterpart of `worktree:setup`. It refuses a worktree with uncommitted
# or untracked work, before stopping anything; the branch is kept. The database
# is dropped only after the worktree is gone, so a worktree that could not be
# removed keeps its database.
# Finding processes by their working directory reads /proc, so that step runs
# on Linux only; elsewhere stop them by hand first.
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: bun run worktree:teardown <worktree path>" >&2
  exit 1
fi

target=$(realpath "$1")
here=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
main=$(git worktree list --porcelain | awk 'NR==1 { print $2 }')

if [ "$target" = "$(realpath "$main")" ]; then
  echo "Refusing: $target is the main checkout, not a worktree." >&2
  exit 1
fi
if ! git worktree list --porcelain | grep -qxF "worktree $target"; then
  echo "Refusing: $target is not a worktree of this repository." >&2
  exit 1
fi

# Refuse before stopping anything: a worktree git would not remove keeps its
# dev servers, and a caller standing inside it would be among the processes.
case "$(pwd -P)" in
  "$target" | "$target"/*)
    echo "Refusing: run this from outside $target." >&2
    exit 1
    ;;
esac
if [ -n "$(git -C "$target" status --porcelain)" ]; then
  echo "Refusing: $target has uncommitted or untracked work." >&2
  exit 1
fi

# The worktree's own databases, read now: the `.env` goes with the worktree.
db_url=""
redis_url=""
if [ -f "$target/apps/api/.env" ]; then
  db_url=$(sed -n 's/^TEST_DATABASE_URL=//p' "$target/apps/api/.env" | tail -n 1)
  redis_url=$(sed -n 's/^TEST_REDIS_URL=//p' "$target/apps/api/.env" | tail -n 1)
fi

# Every process whose working directory is the worktree or inside it.
pids=()
if [ -d /proc ]; then
  for dir in /proc/[0-9]*; do
    cwd=$(readlink "$dir/cwd" 2>/dev/null) || continue
    case "$cwd" in
      "$target" | "$target"/*) pids+=("${dir#/proc/}") ;;
    esac
  done
else
  echo "No /proc here: stop the processes running in $target yourself." >&2
fi

if [ ${#pids[@]} -gt 0 ]; then
  echo "stopping ${#pids[@]} process(es): ${pids[*]}"
  kill "${pids[@]}" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    alive=()
    for pid in "${pids[@]}"; do
      kill -0 "$pid" 2>/dev/null && alive+=("$pid")
    done
    [ ${#alive[@]} -eq 0 ] && break
    sleep 0.5
  done
  if [ ${#alive[@]} -gt 0 ]; then
    echo "still running after 5 s, killing: ${alive[*]}"
    kill -9 "${alive[@]}" 2>/dev/null || true
  fi
fi

git worktree remove "$target"
echo "removed $target"

# Only a database `worktree:setup` made is dropped: the script refuses the
# rest, so a worktree still on the main checkout's `.env` loses nothing.
case "$db_url" in
  */universe_app_wt_*)
    (cd "$here/apps/api" && bun scripts/worktree-db.ts release "$db_url" "$redis_url")
    ;;
esac
