import { defineConfig } from "drizzle-kit";

import { storeUrl } from "./src/libs/test-store";

/**
 * The same store the application picks, by the same rule (`src/env.ts`).
 *
 * `src/env.ts` itself is not imported: drizzle-kit loads this file on its own,
 * outside the app's boot, and `db:generate` needs no database at all. The rule
 * is shared through `libs/test-store.ts`, which imports nothing.
 * `NODE_ENV=test bun run db:migrate` is how the test database is brought up to
 * the current schema, and it refuses a TEST_DATABASE_URL that is missing or
 * names the dev database.
 */
const url =
  process.env.NODE_ENV === "test"
    ? storeUrl("DATABASE_URL", process.env)
    : process.env.DATABASE_URL!;

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
});
