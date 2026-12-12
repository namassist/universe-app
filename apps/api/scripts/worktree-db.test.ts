import { expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertReleasable,
  chooseRedisIndex,
  databaseNameOf,
  envValue,
  indexesUsedBy,
  isWorktreeDatabase,
  pickRedisIndex,
  planProvision,
  poolRedisIndex,
  redisIndexOf,
  redisOptions,
  sameServer,
  withDatabase,
  withEnvValue,
  withLock,
  withRedisIndex,
  worktreeDatabaseName,
} from "./worktree-db";

test("a worktree's database is named after its folder and stays distinct per path", () => {
  const a = worktreeDatabaseName(
    "/work/.claude/worktrees/agent-ae2dd03335db8b865"
  );
  expect(a).toMatch(/^universe_app_wt_agent_ae2dd0[a-z0-9_]*$/);
  expect(isWorktreeDatabase(a)).toBe(true);
  // Same folder name elsewhere is another worktree.
  expect(worktreeDatabaseName("/other/agent-ae2dd03335db8b865")).not.toBe(a);
  // Stable: setup run twice finds the same database.
  expect(
    worktreeDatabaseName("/work/.claude/worktrees/agent-ae2dd03335db8b865")
  ).toBe(a);
});

test("a database name is a Postgres identifier: lower case, under 64 bytes", () => {
  const name = worktreeDatabaseName(
    "/w/Feat Retro-153 / Ünïcode " + "x".repeat(100)
  );
  expect(name).toMatch(/^[a-z0-9_]+$/);
  expect(name.length).toBeLessThanOrEqual(63);
});

test("only a name this script made counts as a worktree database", () => {
  expect(isWorktreeDatabase("universe_app")).toBe(false);
  expect(isWorktreeDatabase("universe_app_test")).toBe(false);
  expect(isWorktreeDatabase("universe_app_wt_")).toBe(false);
  expect(isWorktreeDatabase('universe_app_wt_a"; drop database x; --')).toBe(
    false
  );
  expect(isWorktreeDatabase("universe_app_wt_abc_123")).toBe(true);
});

test("a connection URL is read and rewritten without touching the rest", () => {
  const url = "postgresql://u:p%40ss@localhost:5432/universe_app_test";
  expect(databaseNameOf(url)).toBe("universe_app_test");
  expect(withDatabase(url, "postgres")).toBe(
    "postgresql://u:p%40ss@localhost:5432/postgres"
  );
  expect(redisIndexOf("redis://localhost:6379/3")).toBe(3);
  expect(redisIndexOf("redis://localhost:6379")).toBe(0);
  expect(withRedisIndex("redis://localhost:6379/3", 9)).toBe(
    "redis://localhost:6379/9"
  );
});

test("an env file value is replaced in place, or appended when absent", () => {
  const env = "A=1\nTEST_DATABASE_URL=old # keep\nB=2\n";
  expect(withEnvValue(env, "TEST_DATABASE_URL", "new")).toBe(
    "A=1\nTEST_DATABASE_URL=new\nB=2\n"
  );
  expect(withEnvValue("A=1\n", "X", "y")).toBe("A=1\nX=y\n");
  expect(withEnvValue("A=1", "X", "y")).toBe("A=1\nX=y\n");
  // A commented-out line is not the setting.
  expect(withEnvValue("# X=old\n", "X", "y")).toBe("# X=old\nX=y\n");
});

test("a worktree takes a free Redis index above the ones the main checkout uses", () => {
  const index = pickRedisIndex("/w/a", new Set());
  expect(index).toBeGreaterThanOrEqual(4);
  expect(index).toBeLessThanOrEqual(15);
  expect(pickRedisIndex("/w/a", new Set())).toBe(index);
});

test("a taken Redis index is skipped, and a full pool is an error", () => {
  const first = pickRedisIndex("/w/a", new Set());
  const second = pickRedisIndex("/w/a", new Set([first]));
  expect(second).not.toBe(first);
  const all = new Set(Array.from({ length: 12 }, (_, i) => i + 4));
  expect(() => pickRedisIndex("/w/a", all)).toThrow(/no free Redis/i);
});

// -- the Redis index a URL selects -------------------------------------------

test("a Redis URL selects the index ioredis would, or is refused", () => {
  expect(redisIndexOf("redis://localhost:6379/05")).toBe(5);
  // Number() reads these as 10 and 5, ioredis' parseInt as 1 and 0.
  for (const path of ["1e1", "0x5", "abc", "5abc", "-5", "5.5", "%35", " 5"]) {
    expect(() => redisIndexOf(`redis://localhost:6379/${path}`)).toThrow(
      /index/i
    );
  }
});

test("only an index in the worktree pool is a worktree's", () => {
  expect(poolRedisIndex("redis://localhost:6379/4")).toBe(4);
  expect(poolRedisIndex("redis://u:p@localhost:6379/15")).toBe(15);
  for (const index of [0, 1, 2, 3, 16, 99]) {
    expect(() => poolRedisIndex(`redis://localhost:6379/${index}`)).toThrow(
      /pool/i
    );
  }
  expect(() => poolRedisIndex("redis://localhost:6379")).toThrow(/pool/i);
  expect(() => poolRedisIndex("redis://localhost:6379/1e1")).toThrow();
  // A query string could select another index once ioredis reads the URL.
  expect(() => poolRedisIndex("redis://localhost:6379/5?db=2")).toThrow(
    /query/i
  );
  expect(() => poolRedisIndex("rediss://localhost:6379/5")).toThrow(/redis:/i);
});

test("the connection gets the validated integer, not a re-parsed URL", () => {
  expect(redisOptions("redis://us%40er:p%3Aw@cache.local:6380/5", 5)).toEqual({
    host: "cache.local",
    port: 6380,
    username: "us@er",
    password: "p:w",
    db: 5,
  });
  expect(redisOptions("redis://localhost/7", 7)).toEqual({
    host: "localhost",
    port: 6379,
    db: 7,
  });
});

test("two URLs are the same server only on host and port", () => {
  expect(
    sameServer("redis://localhost:6379/3", "redis://u:p@localhost/2", 6379)
  ).toBe(true);
  expect(
    sameServer("redis://localhost:6379/3", "redis://other:6379/3", 6379)
  ).toBe(false);
  expect(
    sameServer("redis://localhost:6380/3", "redis://localhost/3", 6379)
  ).toBe(false);
  expect(
    sameServer("postgresql://a@db:5432/x", "postgresql://b@db/y", 5432)
  ).toBe(true);
});

// -- the env file ------------------------------------------------------------

test("a key set twice in an env file is read from the last line, as Bun does", () => {
  const env = "TEST_REDIS_URL=redis://a/4\nB=2\nTEST_REDIS_URL=redis://a/9\n";
  expect(envValue(env, "TEST_REDIS_URL")).toBe("redis://a/9");
  expect(envValue(env, "NOPE")).toBeUndefined();
  expect(envValue('X="quoted value"\n', "X")).toBe("quoted value");
  expect(envValue("X='single'\r\n", "X")).toBe("single");
  expect(envValue("X=bare # note\n", "X")).toBe("bare");
  expect(envValue("# X=old\n", "X")).toBeUndefined();
});

test("writing a key leaves exactly one line for it", () => {
  const env = "K=1\nA=x\nK=2\nB=y\nK=3\n";
  const next = withEnvValue(env, "K", "new");
  expect(next.match(/^K=/gm)?.length).toBe(1);
  expect(envValue(next, "K")).toBe("new");
  expect(next).toContain("A=x\n");
  expect(next).toContain("B=y\n");
});

test("the indexes in use are the ones ioredis would select, from the last line", () => {
  const env = "TEST_REDIS_URL=redis://a/4\nTEST_REDIS_URL=redis://a/9\n";
  expect([...indexesUsedBy(env)]).toEqual([9]);
  // `1e1` is 10 to Number and 1 to ioredis: both count as taken.
  expect([...indexesUsedBy("TEST_REDIS_URL=redis://a/1e1\n")].sort()).toEqual([
    1, 10,
  ]);
  expect(indexesUsedBy("A=1\n").size).toBe(0);
});

// -- provisioning ------------------------------------------------------------

const DEV_DB = "postgresql://u:p@localhost:5432/universe_app";
const DEV_REDIS = "redis://u:p@localhost:6379/2";
const never = async () => true;

test("a database name copied from another worktree is replaced by this one's", async () => {
  const root = "/work/mine";
  const foreign = withDatabase(DEV_DB, "universe_app_wt_other_deadbeef");
  const plan = await planProvision({
    root,
    envText: `TEST_DATABASE_URL=${foreign}\nTEST_REDIS_URL=redis://localhost:6379/7\n`,
    devDatabaseUrl: DEV_DB,
    devRedisUrl: DEV_REDIS,
    takenElsewhere: new Set([7]),
    isEmpty: never,
  });
  expect(plan.name).toBe(worktreeDatabaseName(root));
  expect(databaseNameOf(plan.dbUrl)).toBe(plan.name);
  expect(envValue(plan.text, "TEST_DATABASE_URL")).toBe(plan.dbUrl);
  // The copied index was another worktree's too.
  expect(poolRedisIndex(plan.redisUrl)).not.toBe(7);
  expect(envValue(plan.text, "TEST_REDIS_URL")).toBe(plan.redisUrl);
});

test("a second run keeps this worktree's own database and index", async () => {
  const root = "/work/mine";
  const first = await planProvision({
    root,
    envText:
      "TEST_DATABASE_URL=postgresql://u:p@localhost:5432/universe_app_test\nTEST_REDIS_URL=redis://localhost:6379/3\n",
    devDatabaseUrl: DEV_DB,
    devRedisUrl: DEV_REDIS,
    takenElsewhere: new Set(),
    isEmpty: never,
  });
  const second = await planProvision({
    root,
    envText: first.text,
    devDatabaseUrl: DEV_DB,
    devRedisUrl: DEV_REDIS,
    takenElsewhere: new Set(),
    // Its own index has keys in it: that is not a reason to move.
    isEmpty: async () => false,
  });
  expect(second.dbUrl).toBe(first.dbUrl);
  expect(second.redisUrl).toBe(first.redisUrl);
});

test("an index that is not free is not chosen", async () => {
  const seen: string[] = [];
  const chosen = await chooseRedisIndex({
    root: "/w/a",
    baseUrl: "redis://localhost:6379/3",
    devUrl: DEV_REDIS,
    takenElsewhere: new Set(),
    isEmpty: async (url) => {
      seen.push(url);
      return seen.length > 1;
    },
  });
  expect(seen.length).toBe(2);
  expect(poolRedisIndex(chosen.url)).toBe(chosen.index);
  expect(poolRedisIndex(seen[0]!)).not.toBe(chosen.index);
});

test("a Redis host other than the dev one is refused", async () => {
  await expect(
    chooseRedisIndex({
      root: "/w/a",
      baseUrl: "redis://elsewhere:6379/3",
      devUrl: DEV_REDIS,
      takenElsewhere: new Set(),
      isEmpty: never,
    })
  ).rejects.toThrow(/host/i);
});

// -- releasing ---------------------------------------------------------------

const ROOT = "/work/.claude/worktrees/agent-x";
const own = () => withDatabase(DEV_DB, worktreeDatabaseName(ROOT));
const release = (over: Partial<Parameters<typeof assertReleasable>[0]> = {}) =>
  assertReleasable({
    root: ROOT,
    dbUrl: own(),
    redisUrl: "redis://localhost:6379/6",
    devDatabaseUrl: DEV_DB,
    devRedisUrl: DEV_REDIS,
    takenElsewhere: new Set([4, 5]),
    ...over,
  });

test("release accepts this worktree's own database and index", () => {
  expect(release()).toEqual({
    name: worktreeDatabaseName(ROOT),
    index: 6,
  });
});

test("release refuses a database that is not the one derived from this worktree", () => {
  const other = withDatabase(DEV_DB, "universe_app_wt_other_deadbeef");
  expect(() => release({ dbUrl: other })).toThrow(
    /another worktree|not.*derived/i
  );
  expect(() =>
    release({ dbUrl: withDatabase(DEV_DB, "universe_app") })
  ).toThrow();
  expect(() =>
    release({ dbUrl: withDatabase(DEV_DB, "universe_app_test") })
  ).toThrow();
});

test("release refuses an index outside the pool, in use elsewhere, or read oddly", () => {
  for (const url of [
    "redis://localhost:6379/2",
    "redis://localhost:6379/3",
    "redis://localhost:6379/1e1",
    "redis://localhost:6379/0x5",
    "redis://localhost:6379/abc",
    "redis://localhost:6379",
  ]) {
    expect(() => release({ redisUrl: url })).toThrow();
  }
  expect(() => release({ redisUrl: "redis://localhost:6379/5" })).toThrow(
    /in use|another/i
  );
});

test("release refuses a database or Redis server other than the dev one", () => {
  expect(() =>
    release({ dbUrl: own().replace("localhost", "prod.example") })
  ).toThrow(/host/i);
  expect(() => release({ redisUrl: "redis://prod.example:6379/6" })).toThrow(
    /host/i
  );
});

// -- the lock ----------------------------------------------------------------

function lockDir(): string {
  return join(mkdtempSync(join(tmpdir(), "wt-lock-")), "lock");
}

test("two holders of the lock never overlap, and the lock is gone afterwards", async () => {
  const dir = lockDir();
  let inside = 0;
  let overlapped = false;
  const hold = () =>
    withLock(
      dir,
      async () => {
        inside++;
        if (inside > 1) overlapped = true;
        await Bun.sleep(40);
        inside--;
      },
      { pollMs: 5 }
    );
  await Promise.all([hold(), hold(), hold()]);
  expect(overlapped).toBe(false);
  expect(existsSync(dir)).toBe(false);
});

test("the lock is released when the work throws", async () => {
  const dir = lockDir();
  await expect(
    withLock(dir, async () => {
      throw new Error("boom");
    })
  ).rejects.toThrow("boom");
  expect(existsSync(dir)).toBe(false);
});

test("a lock that stays held past the timeout is an error naming it", async () => {
  const dir = lockDir();
  mkdirSync(dir);
  await expect(
    withLock(dir, async () => 1, { timeoutMs: 80, pollMs: 10 })
  ).rejects.toThrow(/lock/i);
  expect(existsSync(dir)).toBe(true);
  rmSync(dir, { recursive: true });
});

test("a lock left by a dead process or an old crash is broken", async () => {
  const old = lockDir();
  mkdirSync(old);
  const past = new Date(Date.now() - 10 * 60_000);
  utimesSync(old, past, past);
  expect(await withLock(old, async () => "ok", { staleMs: 60_000 })).toBe("ok");

  const dead = lockDir();
  mkdirSync(dead);
  // PID 2^22 + 1 is above Linux's default pid_max: no such process.
  await Bun.write(join(dead, "pid"), "4194305");
  expect(await withLock(dead, async () => "ok", { timeoutMs: 500 })).toBe("ok");
});
