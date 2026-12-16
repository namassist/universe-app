/**
 * Which Postgres and which Redis a process uses: under `bun test`, the test
 * run's own.
 *
 * Pure and import-free, so `drizzle.config.ts`, which drizzle-kit loads outside
 * the app's boot, applies the same rule as `src/env.ts`.
 */

type Vars = Record<string, string | undefined>;

export type StoreName = "DATABASE_URL" | "REDIS_URL";

const GUIDE = 'apps/api/AGENTS.md, "Running the API tests"';

/** The variable's value, or undefined when it is unset or blank. */
function valueOf(vars: Vars, key: string): string | undefined {
  return vars[key]?.trim() || undefined;
}

export function storeUrl(name: StoreName, vars: Vars): string {
  if (vars.NODE_ENV !== "test") {
    const url = valueOf(vars, name);
    if (!url) throw new Error(`Missing required env var: ${name}`);
    return url;
  }
  const testName = `TEST_${name}`;
  const url = valueOf(vars, testName);
  if (!url)
    throw new Error(
      `NODE_ENV=test needs ${testName}: without it the tests would write ` +
        `their fixtures into ${name}, the dev store. Point it at one of its ` +
        `own (${GUIDE}).`
    );
  const dev = valueOf(vars, name);
  if (dev && sameStore(name, url, dev))
    throw new Error(
      `${testName} names the same store as ${name}, the dev one: the tests ` +
        `would write their fixtures there. Give them a store of their ` +
        `own (${GUIDE}).`
    );
  return url;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** What a URL leaves out, and what each store then means by it. */
const DEFAULTS: Record<
  StoreName,
  { port: string; store: (url: URL) => string }
> = {
  // Postgres connects to the database named for the user.
  DATABASE_URL: { port: "5432", store: (url) => url.username },
  // Redis selects index 0.
  REDIS_URL: { port: "6379", store: () => "0" },
};

/** Server and database (or Redis index), ignoring how the URL spells them:
 *  password, query, a loopback alias, an omitted default port or database. */
function storeKey(name: StoreName, raw: string): string {
  const url = new URL(raw);
  const defaults = DEFAULTS[name];
  const host = LOOPBACK.has(url.hostname) ? "localhost" : url.hostname;
  const port = url.port || defaults.port;
  const path = url.pathname.replace(/^\/+/, "") || defaults.store(url);
  return `${host}:${port}/${decodeURIComponent(path)}`;
}

function sameStore(name: StoreName, a: string, b: string): boolean {
  try {
    return storeKey(name, a) === storeKey(name, b);
  } catch {
    // A URL that does not parse cannot be told apart, so only the exact text
    // counts as the same; the connection itself reports the bad URL.
    return a === b;
  }
}
