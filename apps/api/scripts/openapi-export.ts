/**
 * Write the whole API's OpenAPI document for an API tool (Bruno, Postman,
 * Insomnia) to a gitignored file, to exercise routes by hand.
 *
 *   bun run openapi:export
 *
 * Import the file into the tool, call `POST /v1/auth/login` first, and the
 * tool's cookie jar sends the session on every request after. Generated from
 * the code each run (`src/openapi-export.ts`) and never committed; the
 * contract stays `docs/openapi-baseline.json`, which this does not touch.
 *
 * Opens no port and reads no table, like `openapi:dump`; `placeholder-env.ts`
 * fills in whatever `.env` does not supply.
 */

import { join, relative } from "node:path";

import { withPlaceholderEnv } from "./placeholder-env";

// Nothing connects to the placeholders; a real `.env` value (PORT) wins.
Object.assign(process.env, withPlaceholderEnv());

const { API_SPEC_PATH, buildApiSpec } = await import("../src/openapi-export");

const root = join(import.meta.dir, "../../..");
const target = join(import.meta.dir, "..", API_SPEC_PATH);

await Bun.write(target, `${JSON.stringify(await buildApiSpec(), null, 2)}\n`);
// The repo's own formatter, as the committed documents are.
const prettier = Bun.spawnSync(["bunx", "prettier", "--write", target], {
  cwd: root,
});
if (prettier.exitCode !== 0) {
  console.error(prettier.stderr.toString());
  process.exit(1);
}
console.log(`wrote ${relative(process.cwd(), target)}`);
process.exit(0);
