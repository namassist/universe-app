import { expect, test } from "bun:test";

import {
  databaseNameOf,
  isWorktreeDatabase,
  pickRedisIndex,
  redisIndexOf,
  withDatabase,
  withEnvValue,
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
