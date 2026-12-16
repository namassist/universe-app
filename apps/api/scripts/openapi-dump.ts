/**
 * Print the composed app's OpenAPI document in a stable, key-sorted form.
 *
 * The proof that a refactor did not change the HTTP contract (ADR-0011):
 * `--check` compares the document with `docs/openapi-baseline.json` and exits
 * 1 on any difference. CI runs it; run it before you push.
 *
 *   bun run openapi:check           compare with the baseline
 *   bun run openapi:dump --write    rewrite the baseline
 *   bun run openapi:dump            print the document
 *
 * Rewrite the baseline only in a PR that is meant to change the contract, and
 * say so in the PR.
 *
 * Opens no port, starts no scheduler or prober and reads no table: the
 * document is built from the route definitions in `src/app.ts`. The composed
 * app still imports the database and cache clients, which need their env
 * vars to exist; `placeholder-env.ts` fills in whatever `.env` does not supply.
 */

import { join } from "node:path";

import { withPlaceholderEnv } from "./placeholder-env";

// Nothing connects to the placeholders; a real `.env` value wins.
Object.assign(process.env, withPlaceholderEnv());

const BASELINE = join(import.meta.dir, "../docs/openapi-baseline.json");

/** Recursively sort object keys so the output does not depend on route order. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, sorted(child)])
    );
  }
  return value;
}

const { app } = await import("../src/app");
const response = await app.handle(new Request("http://localhost/openapi/json"));
if (!response.ok) {
  console.error(`openapi/json answered ${response.status}`);
  process.exit(1);
}
const text = `${JSON.stringify(sorted(await response.json()), null, 2)}\n`;

if (process.argv.includes("--check")) {
  const baseline = await Bun.file(BASELINE).text();
  if (baseline !== text) {
    console.error(
      "The OpenAPI document differs from docs/openapi-baseline.json.\n" +
        "A refactor must not change the contract. If the change is intended, run\n" +
        "`bun run openapi:dump --write` and say so in the PR."
    );
    process.exit(1);
  }
  console.error("OpenAPI document matches the baseline.");
} else if (process.argv.includes("--write")) {
  await Bun.write(BASELINE, text);
  console.error(`wrote ${BASELINE}`);
} else {
  await Bun.write(Bun.stdout, text);
}
process.exit(0);
