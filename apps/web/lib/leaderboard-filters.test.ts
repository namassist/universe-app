/**
 * Peringkat Operator's filter field, for the pill builder.
 *
 *   cd apps/web && bun test lib/leaderboard-filters.test.ts
 */

import { describe, expect, test } from "bun:test";

import { menuSections, pillItems } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

import { leaderboardFilterFields } from "./leaderboard-filters";

const departments = [
  { id: "a", name: "Mining", company: "UPA" },
  { id: "b", name: "Hauling", company: "UPA" },
];
const offered = (fields: ReturnType<typeof leaderboardFilterFields>) =>
  menuSections(fields, {}, "").flatMap((s) => s.fields.map((f) => f.key));

describe("Departemen", () => {
  test("is offered as any of or none of the caller's departments", () => {
    const [field] = leaderboardFilterFields(id, { departments });
    expect(offered(leaderboardFilterFields(id, { departments }))).toEqual([
      "department",
    ]);
    expect(field!.label).toBe("Departemen");
    expect(field!.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(field!.options).toEqual([
      { value: "a", label: "Mining · UPA" },
      { value: "b", label: "Hauling · UPA" },
    ]);
  });

  test("is hidden from a scoped caller, menu and pill", () => {
    const fields = leaderboardFilterFields(id, { departments, scoped: true });
    expect(fields.every((f) => f.hidden)).toBe(true);
    expect(offered(fields)).toEqual([]);
  });

  test("its pill names the departments chosen", () => {
    const [pill] = pillItems(leaderboardFilterFields(id, { departments }), {
      department: { type: "choice", operator: "notin", values: ["b"] },
    });
    expect(pill).toMatchObject({ key: "department", value: "b" });
    expect(pill!.text).toContain("Hauling · UPA");
  });
});
