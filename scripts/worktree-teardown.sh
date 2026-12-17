#!/usr/bin/env bash
# Remove a git worktree made for an agent or a ticket: stop the processes still
# running inside it (a `next dev` or an API it started), remove it, then drop
# the test database and empty the Redis index `worktree:setup` gave it.
#
#   bun run worktree:teardown <path>
#
# The counterpart of `worktree:setup`. Every refusal comes before anything is
# stopped or removed: a worktree with uncommitted or untracked work, a caller
# standing inside it, and a `.env` whose database or Redis index is not the
# one `worktree:setup` gave this worktree. The database is dropped only after
# the worktree is gone, so a worktree that could not be removed keeps its
# database; the branch is kept, except a `worktree-agent-*` branch the harness
# made for the worktree, which goes once it is merged (`git branch -d`).
# Everything the script needs (`apps/api`, `worktree-db.ts`) is taken from the
# main checkout, never from the worktree being removed, so it can be run from
# anywhere outside that worktree. Finding processes by their working directory
# reads /proc, so that step runs on Linux only; elsewhere stop them by hand
# first.
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: bun run worktree:teardown <worktree path>" >&2
  exit 1
fi

target=$(realpath "$1")
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
api="$main/apps/api"

if [ "$target" = "$(realpath "$main")" ]; then
  echo "Refusing: $target is the main checkout, not a worktree." >&2
  exit 1
fi
if ! git worktree list --porcelain | grep -qxF "worktree $target"; then
  echo "Refusing: $target is not a worktree of this repository." >&2
  exit 1
fi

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

# The worktree's own databases, read and checked now: the `.env` goes with the
# worktree. A worktree never given its own database (no TEST_DATABASE_URL, or
# the main checkout's still there) has nothing to drop.
db_url=""
redis_url=""
drop_db=0
env_file="$target/apps/api/.env"
if [ -f "$env_file" ] && grep -q '^TEST_DATABASE_URL=' "$env_file"; then
  if [ ! -f "$api/scripts/worktree-db.ts" ]; then
    echo "Refusing: $api/scripts/worktree-db.ts is missing, so the database of $target could not be dropped." >&2
    exit 1
  fi
  db_url=$(cd "$api" && bun scripts/worktree-db.ts env "$env_file" TEST_DATABASE_URL)
  redis_url=$(cd "$api" && bun scripts/worktree-db.ts env "$env_file" TEST_REDIS_URL)
  case "$db_url" in
    */universe_app_wt_*)
      if [ -z "$redis_url" ]; then
        echo "Refusing: $env_file sets TEST_DATABASE_URL but no TEST_REDIS_URL." >&2
        exit 1
      fi
      (cd "$api" && bun scripts/worktree-db.ts check-release "$target" "$db_url" "$redis_url") || {
        echo "Refusing: fix TEST_DATABASE_URL and TEST_REDIS_URL in $env_file, or remove the worktree by hand." >&2
        exit 1
      }
      drop_db=1
      ;;
  esac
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

branch=$(git -C "$target" symbolic-ref --quiet --short HEAD || true)
git worktree remove "$target"
echo "removed $target"
case "$branch" in
  worktree-agent-*)
    git branch -d "$branch" >/dev/null 2>&1 \
      && echo "deleted merged branch $branch" \
      || echo "kept $branch: not merged" ;;
esac

# Only the database `worktree:setup` made for this worktree is dropped (checked
# above), so a worktree still on the main checkout's `.env` loses nothing.
if [ "$drop_db" -eq 1 ]; then
  (cd "$api" && bun scripts/worktree-db.ts release "$target" "$db_url" "$redis_url")
fi
