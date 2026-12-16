import { describe, expect, test } from "bun:test";

import { storeUrl } from "../test-store";

const DEV_DB = "postgresql://app:pw@localhost:5432/universe_app";
const TEST_DB = "postgresql://app:pw@localhost:5432/universe_app_test";

describe("outside a test run", () => {
  test("the store is the plain variable, whatever TEST_ says", () => {
    expect(
      storeUrl("DATABASE_URL", {
        NODE_ENV: "development",
        DATABASE_URL: DEV_DB,
        TEST_DATABASE_URL: TEST_DB,
      })
    ).toBe(DEV_DB);
  });

  test("a missing variable fails on boot, as every required one does", () => {
    expect(() =>
      storeUrl("REDIS_URL", { NODE_ENV: "production", REDIS_URL: "" })
    ).toThrow("Missing required env var: REDIS_URL");
  });
});

describe("under bun test", () => {
  test("the store is the TEST_ variable", () => {
    expect(
      storeUrl("DATABASE_URL", {
        NODE_ENV: "test",
        DATABASE_URL: DEV_DB,
        TEST_DATABASE_URL: TEST_DB,
      })
    ).toBe(TEST_DB);
  });

  /* The old fallback: a machine with no TEST_ variable ran the suite against
     the dev database, a copy of production, and left its fixtures there. */
  test("with no TEST_ variable it refuses, and never falls back to the dev store", () => {
    for (const absent of [undefined, "", "  "])
      expect(() =>
        storeUrl("DATABASE_URL", {
          NODE_ENV: "test",
          DATABASE_URL: DEV_DB,
          TEST_DATABASE_URL: absent,
        })
      ).toThrow("TEST_DATABASE_URL");
  });

  /* Copying the dev line into TEST_ is the easy mistake, and the spelling of
     the copy does not make it another store. */
  test.each([
    ["DATABASE_URL", DEV_DB, DEV_DB],
    [
      "DATABASE_URL",
      DEV_DB,
      "postgres://other:secret@127.0.0.1/universe_app?sslmode=disable",
    ],
    ["REDIS_URL", "redis://localhost:6379/2", "redis://127.0.0.1/2"],
    ["REDIS_URL", "redis://localhost:6379", "redis://localhost:6379/0"],
    // Postgres reads a URL with no database as the database named for the user.
    [
      "DATABASE_URL",
      "postgresql://universe_app:pw@localhost/universe_app",
      "postgresql://universe_app:pw@localhost",
    ],
  ] as const)(
    "%s is refused when TEST_ names the dev store",
    (name, dev, testUrl) => {
      expect(() =>
        storeUrl(name, {
          NODE_ENV: "test",
          [name]: dev,
          [`TEST_${name}`]: testUrl,
        })
      ).toThrow(`TEST_${name}`);
    }
  );

  /* The main checkout's tests run on the dev servers, in a database and a
     Redis index of their own. */
  test.each([
    ["DATABASE_URL", DEV_DB, TEST_DB],
    ["REDIS_URL", "redis://localhost:6379/2", "redis://localhost:6379/3"],
    ["REDIS_URL", "redis://localhost:6379/2", "redis://localhost:6380/2"],
  ] as const)(
    "%s on the same server, another store, is allowed",
    (name, dev, testUrl) => {
      expect(
        storeUrl(name, {
          NODE_ENV: "test",
          [name]: dev,
          [`TEST_${name}`]: testUrl,
        })
      ).toBe(testUrl);
    }
  );
});
