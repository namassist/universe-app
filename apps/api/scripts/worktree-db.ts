/**
 * A git worktree's own test database and Redis index, so its tests and its
 * migrations cannot touch another worktree's or the main checkout's.
 *
 * Called by `bun run worktree:setup` and `bun run worktree:teardown`, from the
 * worktree's `apps/api`; there is no reason to run it by hand.
 *
 *   bun scripts/worktree-db.ts provision
 *       Creates `universe_app_wt_<folder>_<hash>`, picks a free Redis index,
 *       points this worktree's `.env` (TEST_DATABASE_URL, TEST_REDIS_URL) at
 *       them, migrates the database to the branch's schema and seeds it.
 *       Run again, it reuses both and migrates whatever is new.
 *
 *   bun scripts/worktree-db.ts release <TEST_DATABASE_URL> <TEST_REDIS_URL>
 *       Drops that database and empties that Redis index. Refuses anything
 *       this script did not create, so a wrong argument cannot reach the main
 *       checkout's `universe_app` or `universe_app_test`.
 *
 * The dev database (DATABASE_URL, REDIS_URL) is left as it is: see
 * `docs/workflow.md`, "Worktrees and the database".
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Redis } from "ioredis";
import postgres from "postgres";

const PREFIX = "universe_app_wt_";

/** Redis indexes a worktree may take. 0-1 belong to other projects, 2 is dev
 *  and 3 is the main checkout's test run; Redis ships 16 (0-15). */
const REDIS_POOL = { first: 4, last: 15 };

function sha1(text: string): string {
  return createHash("sha1").update(text).digest("hex");
}

export function worktreeDatabaseName(root: string): string {
  const slug =
    basename(root)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 30) || "wt";
  return `${PREFIX}${slug}_${sha1(root).slice(0, 8)}`;
}

/** Whether `name` is one this script makes. Also what keeps `release` from
 *  dropping anything else, and from interpolating anything odd into SQL. */
export function isWorktreeDatabase(name: string): boolean {
  return name.length <= 63 && new RegExp(`^${PREFIX}[a-z0-9_]+$`).test(name);
}

export function databaseNameOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.slice(1));
}

export function withDatabase(url: string, name: string): string {
  const next = new URL(url);
  next.pathname = `/${name}`;
  return next.toString();
}

export function redisIndexOf(url: string): number {
  const path = new URL(url).pathname.slice(1);
  return path === "" ? 0 : Number(path);
}

export function withRedisIndex(url: string, index: number): string {
  const next = new URL(url);
  next.pathname = `/${index}`;
  return next.toString();
}

/** `KEY=value` set in an env file's text: replaced in place, else appended. A
 *  commented-out line is not the setting. */
export function withEnvValue(text: string, key: string, value: string): string {
  const line = new RegExp(`^${key}=.*$`, "m");
  if (line.test(text)) return text.replace(line, `${key}=${value}`);
  return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${key}=${value}\n`;
}

/** The first free index in the pool, starting from a point that depends on the
 *  worktree so that two set up at once do not reach for the same one. */
export function pickRedisIndex(root: string, taken: Set<number>): number {
  const size = REDIS_POOL.last - REDIS_POOL.first + 1;
  const start = parseInt(sha1(root).slice(0, 6), 16) % size;
  for (let i = 0; i < size; i++) {
    const index = REDIS_POOL.first + ((start + i) % size);
    if (!taken.has(index)) return index;
  }
  throw new Error(
    `No free Redis index: ${REDIS_POOL.first}-${REDIS_POOL.last} are all taken. ` +
      "Tear a worktree down (bun run worktree:teardown)."
  );
}

// -- the commands ------------------------------------------------------------

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run this from apps/api.`);
  return value;
}

function git(args: string[]): string {
  const run = Bun.spawnSync(["git", ...args]);
  if (run.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed`);
  return run.stdout.toString().trim();
}

/** Every checkout's `TEST_REDIS_URL` index, from the `.env` it carries. */
function redisIndexesInUse(): Set<number> {
  const used = new Set<number>();
  const listing = git(["worktree", "list", "--porcelain"]);
  for (const line of listing.split("\n")) {
    if (!line.startsWith("worktree ")) continue;
    const file = join(line.slice("worktree ".length), "apps/api/.env");
    if (!existsSync(file)) continue;
    const found = readFileSync(file, "utf8").match(/^TEST_REDIS_URL=(.+)$/m);
    if (found) used.add(redisIndexOf(found[1]!.trim()));
  }
  return used;
}

async function redisIsEmpty(url: string): Promise<boolean> {
  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    return (await redis.dbsize()) === 0;
  } finally {
    redis.disconnect();
  }
}

function run(cmd: string[], env: Record<string, string>): void {
  const done = Bun.spawnSync(cmd, {
    env: { ...process.env, ...env },
    stdout: "inherit",
    stderr: "inherit",
  });
  if (done.exitCode !== 0) {
    throw new Error(`${cmd.join(" ")} exited with ${done.exitCode}`);
  }
}

async function provision(): Promise<void> {
  const root = git(["rev-parse", "--show-toplevel"]);
  const main = git(["worktree", "list", "--porcelain"])
    .split("\n")[0]!
    .slice("worktree ".length);
  if (root === main) {
    throw new Error("The main checkout keeps the existing databases.");
  }

  const current = process.env.TEST_DATABASE_URL ?? "";
  const reuse = current !== "" && isWorktreeDatabase(databaseNameOf(current));
  const name = reuse ? databaseNameOf(current) : worktreeDatabaseName(root);
  const dbUrl = withDatabase(need("DATABASE_URL"), name);

  let redisUrl = process.env.TEST_REDIS_URL ?? "";
  const ownIndex = redisUrl === "" ? 0 : redisIndexOf(redisUrl);
  if (!(reuse && ownIndex >= REDIS_POOL.first && ownIndex <= REDIS_POOL.last)) {
    const taken = redisIndexesInUse();
    for (;;) {
      const index = pickRedisIndex(root, taken);
      redisUrl = withRedisIndex(need("TEST_REDIS_URL"), index);
      // An index with keys in it is somebody's: skip it rather than share it.
      if (await redisIsEmpty(redisUrl)) break;
      taken.add(index);
    }
  }

  const admin = postgres(withDatabase(need("DATABASE_URL"), "postgres"), {
    max: 1,
  });
  try {
    const [found] =
      await admin`select 1 from pg_database where datname = ${name}`;
    if (!found) {
      await admin.unsafe(`create database "${name}"`);
      console.log(`created database ${name}`);
    }
  } finally {
    await admin.end();
  }

  const envFile = join(process.cwd(), ".env");
  let text = readFileSync(envFile, "utf8");
  text = withEnvValue(text, "TEST_DATABASE_URL", dbUrl);
  text = withEnvValue(text, "TEST_REDIS_URL", redisUrl);
  writeFileSync(envFile, text);
  console.log(
    `.env: tests use ${name} and Redis index ${redisIndexOf(redisUrl)}`
  );

  // NODE_ENV=test is what makes the migration and the seed read the TEST_
  // variables; passing them explicitly means no ambient value can send either
  // to another database.
  const env = {
    NODE_ENV: "test",
    TEST_DATABASE_URL: dbUrl,
    TEST_REDIS_URL: redisUrl,
  };
  run(["bun", "run", "db:migrate"], env);
  run(["bun", "--env-file=.env", "src/db/seed.ts"], env);
}

async function release(dbUrl: string, redisUrl: string): Promise<void> {
  const name = databaseNameOf(dbUrl);
  if (!isWorktreeDatabase(name)) {
    throw new Error(`Refusing to drop ${name}: not a worktree database.`);
  }
  const admin = postgres(withDatabase(dbUrl, "postgres"), { max: 1 });
  try {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
    console.log(`dropped database ${name}`);
  } finally {
    await admin.end();
  }

  const index = redisIndexOf(redisUrl);
  if (index < REDIS_POOL.first || index > REDIS_POOL.last) {
    console.log(`left Redis index ${index} alone: not a worktree's`);
    return;
  }
  const redis = new Redis(redisUrl, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  try {
    await redis.connect();
    await redis.flushdb();
    console.log(`emptied Redis index ${index}`);
  } catch (error) {
    console.error(`could not empty Redis index ${index}: ${error}`);
  } finally {
    redis.disconnect();
  }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "provision") await provision();
    else if (command === "release" && args.length === 2)
      await release(args[0]!, args[1]!);
    else
      throw new Error("Usage: worktree-db.ts provision | release <db> <redis>");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  process.exit(0);
}
