/**
 * A git worktree's own test database and Redis index, so its tests and its
 * migrations cannot touch another worktree's or the main checkout's.
 *
 * Called by `bun run worktree:setup` and `bun run worktree:teardown`, from the
 * `apps/api` of a checkout; there is no reason to run it by hand.
 *
 *   bun scripts/worktree-db.ts provision
 *       Creates `universe_app_wt_<folder>_<hash>`, picks a free Redis index,
 *       points this worktree's `.env` (TEST_DATABASE_URL, TEST_REDIS_URL) at
 *       them, migrates the database to the branch's schema and seeds it.
 *       The name is always derived from this worktree: a name copied in from
 *       another worktree's `.env` is replaced, and so is an index another
 *       checkout's `.env` uses. Picking and writing happen under a lock
 *       (`mkdir` in the shared git dir), so two setups at once never take the
 *       same index. Run again, it reuses its own database and index.
 *
 *   bun scripts/worktree-db.ts release <worktree> <TEST_DATABASE_URL> <TEST_REDIS_URL>
 *       Drops that database and empties that Redis index, only when the
 *       database is the one derived from `<worktree>`, the index is a pool
 *       index (4-15) written as plain digits that no other checkout uses, and
 *       both servers are the dev ones (DATABASE_URL, REDIS_URL). Anything else
 *       is refused, so a wrong argument cannot reach `universe_app`,
 *       `universe_app_test` or another worktree's data.
 *
 *   bun scripts/worktree-db.ts check-release <worktree> <db> <redis>
 *       The same refusals, touching nothing: teardown asks before it removes
 *       the worktree.
 *
 *   bun scripts/worktree-db.ts env <file> <KEY>
 *       Prints the value a Bun dotenv file gives KEY (the last line wins,
 *       quotes stripped), for the teardown script.
 *
 * The dev database (DATABASE_URL, REDIS_URL) is left as it is: see
 * `docs/workflow.md`, "Worktrees and the database".
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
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

/** The index a Redis URL selects: no path is 0, plain digits are that number.
 *  Anything else (`1e1`, `0x5`, `abc`) is refused rather than guessed: Number()
 *  and ioredis' parseInt read them differently, and a wrong guess would empty
 *  somebody else's index. */
export function redisIndexOf(url: string): number {
  const path = new URL(url).pathname.slice(1);
  if (path === "") return 0;
  if (!/^\d+$/.test(path)) {
    throw new Error(
      `Redis index "${path}" in ${redactUrl(url)} is not digits.`
    );
  }
  return Number(path);
}

/** The index of a URL that a worktree may own: plain digits within the pool,
 *  `redis:` only, and no query string that could select another index. */
export function poolRedisIndex(url: string): number {
  const parsed = new URL(url);
  if (parsed.protocol !== "redis:") {
    throw new Error(`${redactUrl(url)} is not a redis: URL.`);
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error(`${redactUrl(url)} has a query or fragment.`);
  }
  const index = redisIndexOf(url);
  if (index < REDIS_POOL.first || index > REDIS_POOL.last) {
    throw new Error(
      `Redis index ${index} is outside the worktree pool ` +
        `${REDIS_POOL.first}-${REDIS_POOL.last}.`
    );
  }
  return index;
}

/** Connection options with the validated integer as `db`, so ioredis never
 *  parses the path itself. */
export function redisOptions(url: string, index: number) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname.replace(/^\[|\]$/g, ""),
    port: parsed.port === "" ? 6379 : Number(parsed.port),
    ...(parsed.username === ""
      ? {}
      : { username: decodeURIComponent(parsed.username) }),
    ...(parsed.password === ""
      ? {}
      : { password: decodeURIComponent(parsed.password) }),
    db: index,
  };
}

/** Same host and port; credentials and path do not matter. */
export function sameServer(a: string, b: string, defaultPort: number): boolean {
  const key = (url: string) => {
    const parsed = new URL(url);
    const port = parsed.port === "" ? defaultPort : Number(parsed.port);
    return `${parsed.hostname.toLowerCase()}:${port}`;
  };
  return key(a) === key(b);
}

function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    return parsed.toString();
  } catch {
    return "<unparsable URL>";
  }
}

export function withRedisIndex(url: string, index: number): string {
  const next = new URL(url);
  next.pathname = `/${index}`;
  return next.toString();
}

/** What a Bun dotenv file gives `key`: the last `KEY=` line, with surrounding
 *  quotes stripped, or an inline ` # comment` cut when unquoted. Undefined when
 *  no line sets it; a commented-out line is not the setting. */
export function envValue(text: string, key: string): string | undefined {
  const lines = text.split("\n").filter((line) => line.startsWith(`${key}=`));
  const last = lines.at(-1);
  if (last === undefined) return undefined;
  const raw = last.slice(key.length + 1).trim();
  const quote = raw[0];
  if ((quote === '"' || quote === "'" || quote === "`") && raw.length > 1) {
    const close = raw.indexOf(quote, 1);
    if (close > 0) return raw.slice(1, close);
  }
  return raw.replace(/\s+#.*$/, "");
}

/** `KEY=value` set in an env file's text, as the only line for that key: the
 *  last one (the one readers use) is replaced in place and earlier ones go,
 *  else it is appended. A commented-out line is not the setting. */
export function withEnvValue(text: string, key: string, value: string): string {
  const lines = text.split("\n");
  const own = (line: string) => line.startsWith(`${key}=`);
  const at = lines.findLastIndex(own);
  if (at === -1) {
    return `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${key}=${value}\n`;
  }
  lines[at] = `${key}=${value}`;
  return lines.filter((line, i) => i === at || !own(line)).join("\n");
}

/** Every Redis index an env file's `TEST_REDIS_URL` may select. Counts both the
 *  strict reading and ioredis' own (`1e1` is 10 and 1), so an odd value blocks
 *  more indexes rather than fewer. */
export function indexesUsedBy(text: string): Set<number> {
  const used = new Set<number>();
  const url = envValue(text, "TEST_REDIS_URL");
  if (!url) return used;
  let path: string;
  try {
    path = new URL(url).pathname.slice(1);
  } catch {
    return used;
  }
  const lenient = Number.parseInt(path, 10);
  if (Number.isInteger(lenient)) used.add(lenient);
  if (path === "") used.add(0);
  else if (/^\d+$/.test(path)) used.add(Number(path));
  else if (Number.isInteger(Number(path))) used.add(Number(path));
  return used;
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

// -- decisions, without I/O ---------------------------------------------------

type RedisChoice = { url: string; index: number };

/** This worktree's Redis index: the one its `.env` has when that is a pool
 *  index nobody else uses, else the first free one that is empty. */
export async function chooseRedisIndex(opts: {
  root: string;
  /** The `TEST_REDIS_URL` the worktree starts from. */
  baseUrl: string;
  /** `REDIS_URL`: the server a worktree's index must live on. */
  devUrl: string;
  /** Indexes the other checkouts' `.env` files use. */
  takenElsewhere: Set<number>;
  isEmpty: (url: string) => Promise<boolean>;
}): Promise<RedisChoice> {
  const { root, baseUrl, devUrl, takenElsewhere, isEmpty } = opts;
  if (!sameServer(baseUrl, devUrl, 6379)) {
    throw new Error(
      `TEST_REDIS_URL host differs from REDIS_URL: ${redactUrl(baseUrl)} ` +
        `vs ${redactUrl(devUrl)}. Refusing to pick an index there.`
    );
  }
  try {
    const own = poolRedisIndex(baseUrl);
    if (!takenElsewhere.has(own)) return { url: baseUrl, index: own };
  } catch {
    // Not a worktree index (the main checkout's, or malformed): pick one.
  }
  const taken = new Set(takenElsewhere);
  for (;;) {
    const index = pickRedisIndex(root, taken);
    const url = withRedisIndex(baseUrl, index);
    // An index with keys in it is somebody's: skip it rather than share it.
    if (await isEmpty(url)) return { url, index };
    taken.add(index);
  }
}

/** What provision writes into `.env`. The database name always comes from this
 *  worktree, whatever the `.env` says: one copied from another worktree would
 *  share its database, and its teardown would drop the other's data. */
export async function planProvision(opts: {
  root: string;
  envText: string;
  devDatabaseUrl: string;
  devRedisUrl: string;
  takenElsewhere: Set<number>;
  isEmpty: (url: string) => Promise<boolean>;
}): Promise<{ name: string; dbUrl: string; redisUrl: string; text: string }> {
  const name = worktreeDatabaseName(opts.root);
  const dbUrl = withDatabase(opts.devDatabaseUrl, name);
  const baseUrl = envValue(opts.envText, "TEST_REDIS_URL") || opts.devRedisUrl;
  const { url: redisUrl } = await chooseRedisIndex({
    root: opts.root,
    baseUrl,
    devUrl: opts.devRedisUrl,
    takenElsewhere: opts.takenElsewhere,
    isEmpty: opts.isEmpty,
  });
  let text = withEnvValue(opts.envText, "TEST_DATABASE_URL", dbUrl);
  text = withEnvValue(text, "TEST_REDIS_URL", redisUrl);
  return { name, dbUrl, redisUrl, text };
}

/** Throws unless dropping `dbUrl` and emptying `redisUrl` can only touch what
 *  the worktree at `root` owns. */
export function assertReleasable(opts: {
  root: string;
  dbUrl: string;
  redisUrl: string;
  devDatabaseUrl: string;
  devRedisUrl: string;
  takenElsewhere: Set<number>;
}): { name: string; index: number } {
  const name = databaseNameOf(opts.dbUrl);
  if (!isWorktreeDatabase(name)) {
    throw new Error(`Refusing to drop ${name}: not a worktree database.`);
  }
  const expected = worktreeDatabaseName(opts.root);
  if (name !== expected) {
    throw new Error(
      `Refusing to drop ${name}: it belongs to another worktree; ` +
        `${opts.root} is ${expected}.`
    );
  }
  if (!sameServer(opts.dbUrl, opts.devDatabaseUrl, 5432)) {
    throw new Error(`Refusing: the database host differs from DATABASE_URL.`);
  }
  if (!sameServer(opts.redisUrl, opts.devRedisUrl, 6379)) {
    throw new Error(`Refusing: the Redis host differs from REDIS_URL.`);
  }
  const index = poolRedisIndex(opts.redisUrl);
  if (opts.takenElsewhere.has(index)) {
    throw new Error(
      `Refusing to empty Redis index ${index}: another checkout's .env uses it.`
    );
  }
  return { name, index };
}

// -- the lock ------------------------------------------------------------------

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function lockIsStale(dir: string, staleMs: number): boolean {
  try {
    if (Date.now() - statSync(dir).mtimeMs > staleMs) return true;
    const pid = Number(readFileSync(join(dir, "pid"), "utf8").trim());
    return Number.isInteger(pid) && pid > 0 && !processIsAlive(pid);
  } catch {
    return false;
  }
}

/** Runs `work` while holding `dir` as a lock, taken with `mkdir` (atomic, and
 *  it works across worktrees when `dir` is under the shared git dir). A lock
 *  whose owner has died, or older than `staleMs`, is broken; a lock held past
 *  `timeoutMs` is an error. Breaking renames the directory away first, so only
 *  one of several waiters wins it. */
export async function withLock<T>(
  dir: string,
  work: () => Promise<T>,
  opts: { timeoutMs?: number; staleMs?: number; pollMs?: number } = {}
): Promise<T> {
  const { timeoutMs = 30_000, staleMs = 60_000, pollMs = 100 } = opts;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      mkdirSync(dir);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (lockIsStale(dir, staleMs)) {
      const away = `${dir}.stale-${process.pid}-${Date.now()}`;
      try {
        renameSync(dir, away);
        rmSync(away, { recursive: true, force: true });
      } catch {
        // Another waiter broke it first.
      }
      continue;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `Another worktree setup holds the lock ${dir}. If none is running, ` +
          "remove that directory."
      );
    }
    await Bun.sleep(pollMs);
  }
  try {
    writeFileSync(join(dir, "pid"), String(process.pid));
    return await work();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

function worktreeRoots(): string[] {
  return git(["worktree", "list", "--porcelain"])
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => resolve(line.slice("worktree ".length)));
}

/** Every other checkout's `TEST_REDIS_URL` indexes, from the `.env` it carries. */
function redisIndexesInUse(except: string): Set<number> {
  const used = new Set<number>();
  for (const root of worktreeRoots()) {
    if (root === resolve(except)) continue;
    const file = join(root, "apps/api/.env");
    if (!existsSync(file)) continue;
    for (const index of indexesUsedBy(readFileSync(file, "utf8"))) {
      used.add(index);
    }
  }
  return used;
}

async function redisIsEmpty(url: string): Promise<boolean> {
  const redis = new Redis({
    ...redisOptions(url, poolRedisIndex(url)),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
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
  if (root === worktreeRoots()[0]) {
    throw new Error("The main checkout keeps the existing databases.");
  }
  const devDatabaseUrl = need("DATABASE_URL");
  const devRedisUrl = need("REDIS_URL");
  const envFile = join(process.cwd(), ".env");
  const lockDir = join(
    git(["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    "universe-worktree-db.lock"
  );

  // Picking an index and writing it down is one step: another setup that read
  // the `.env` files before this write would take the same index.
  const plan = await withLock(lockDir, async () => {
    const envText = readFileSync(envFile, "utf8");
    const planned = await planProvision({
      root,
      envText,
      devDatabaseUrl,
      devRedisUrl,
      takenElsewhere: redisIndexesInUse(root),
      isEmpty: redisIsEmpty,
    });
    const before = envValue(envText, "TEST_DATABASE_URL");
    if (before && databaseNameOf(before) !== planned.name) {
      console.log(
        `replacing database ${databaseNameOf(before)} (not this worktree's)`
      );
    }
    writeFileSync(envFile, planned.text);
    return planned;
  });
  const { name, dbUrl, redisUrl } = plan;
  console.log(
    `.env: tests use ${name} and Redis index ${poolRedisIndex(redisUrl)}`
  );

  const admin = postgres(withDatabase(devDatabaseUrl, "postgres"), { max: 1 });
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

function releasable(worktree: string, dbUrl: string, redisUrl: string) {
  const root = resolve(worktree);
  return assertReleasable({
    root,
    dbUrl,
    redisUrl,
    devDatabaseUrl: need("DATABASE_URL"),
    devRedisUrl: need("REDIS_URL"),
    takenElsewhere: redisIndexesInUse(root),
  });
}

async function release(
  worktree: string,
  dbUrl: string,
  redisUrl: string
): Promise<void> {
  const { name, index } = releasable(worktree, dbUrl, redisUrl);
  const admin = postgres(withDatabase(dbUrl, "postgres"), { max: 1 });
  try {
    await admin.unsafe(`drop database if exists "${name}" with (force)`);
    console.log(`dropped database ${name}`);
  } finally {
    await admin.end();
  }

  const redis = new Redis({
    ...redisOptions(redisUrl, index),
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
    else if (command === "release" && args.length === 3)
      await release(args[0]!, args[1]!, args[2]!);
    else if (command === "check-release" && args.length === 3) {
      const { name, index } = releasable(args[0]!, args[1]!, args[2]!);
      console.log(`ok: ${name}, Redis index ${index}`);
    } else if (command === "env" && args.length === 2) {
      const file = args[0]!;
      const text = existsSync(file) ? readFileSync(file, "utf8") : "";
      console.log(envValue(text, args[1]!) ?? "");
    } else
      throw new Error(
        "Usage: worktree-db.ts provision | release <worktree> <db> <redis> | " +
          "check-release <worktree> <db> <redis> | env <file> <KEY>"
      );
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  process.exit(0);
}
