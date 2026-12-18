/**
 * The barrel is the one list of schema files: `db` builds its `schema` from
 * it and `drizzle.config.ts` points `db:generate` at it. A table in a file the
 * barrel does not export reaches neither, and the failure shows up as a
 * missing table in a generated migration rather than here (schema rule,
 * "Registration").
 */

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const folder = join(import.meta.dir, "..");
const barrel = readFileSync(join(folder, "index.ts"), "utf8");
/** One barrel line: `export * from "./<aggregate>";`, nothing else. */
const exportLine = /^export \* from "\.\/([a-z-]+)";$/;

test("the barrel exports every aggregate file in the folder", () => {
  const aggregates = readdirSync(folder)
    .filter((name) => name.endsWith(".ts") && name !== "index.ts")
    .map((name) => name.replace(/\.ts$/, ""))
    .sort();
  const exported = barrel
    .split("\n")
    .map((line) => exportLine.exec(line)?.[1])
    .filter((name) => name !== undefined)
    .sort();

  expect(exported).toEqual(aggregates);
});

test("the barrel holds nothing but those exports", () => {
  const other = barrel
    .split("\n")
    .filter((line) => line.trim() !== "")
    .filter((line) => !exportLine.test(line));

  expect(other).toEqual([]);
});
