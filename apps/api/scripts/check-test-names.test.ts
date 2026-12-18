import { expect, test } from "bun:test";

import { testNameViolations } from "./check-test-names";

const sources = new Set([
  "modules/fleet/index.ts",
  "modules/fleet/units.ts",
  "modules/fleet/unit-status.ts",
]);
const exists = (path: string) => sources.has(path);

test("a test named after a source file of its module passes; one naming no file is reported", () => {
  expect(
    testNameViolations(
      [
        "modules/fleet/test/units.test.ts",
        "modules/fleet/test/index.test.ts",
        "modules/fleet/test/history.test.ts",
      ],
      exists
    )
  ).toEqual(["modules/fleet/test/history.test.ts"]);
});

test("an aspect after a dot names one side of the file; the part before the dot must still be a file", () => {
  expect(
    testNameViolations(
      [
        "modules/fleet/test/units.list.test.ts",
        "modules/fleet/test/unit-status.readonly.test.ts",
        "modules/fleet/test/units-list.test.ts",
        "modules/fleet/test/history.units.test.ts",
      ],
      exists
    )
  ).toEqual([
    "modules/fleet/test/units-list.test.ts",
    "modules/fleet/test/history.units.test.ts",
  ]);
});

test("a source file with a dotted name is matched whole, with or without an aspect", () => {
  const withRepository = (path: string) =>
    path === "libs/repositories/employee.repository.ts";
  expect(
    testNameViolations(
      [
        "libs/repositories/test/employee.repository.test.ts",
        "libs/repositories/test/employee.repository.scope.test.ts",
        "libs/repositories/test/employee.test.ts",
        "libs/repositories/test/role.repository.test.ts",
      ],
      withRepository
    )
  ).toEqual([
    "libs/repositories/test/employee.test.ts",
    "libs/repositories/test/role.repository.test.ts",
  ]);
});

test("a test beside its code is reported; src/test/ holds cross-feature tests under any name", () => {
  const withDb = (path: string) => exists(path) || path === "db/seed.ts";
  expect(
    testNameViolations(
      [
        "db/seed.test.ts",
        "modules/fleet/units.test.ts",
        "test/openapi-examples.test.ts",
      ],
      withDb
    )
  ).toEqual(["db/seed.test.ts", "modules/fleet/units.test.ts"]);
});
