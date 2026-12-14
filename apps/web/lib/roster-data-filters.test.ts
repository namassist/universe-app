import { describe, expect, test } from "bun:test";

import { ROSTER_FILTER_SPEC } from "@universe/contracts";

import { appliedFilters } from "@/lib/filters";
import { id } from "@/lib/i18n/id";
import {
  rosterDataFilterFields,
  rosterMonthLabel,
} from "@/lib/roster-data-filters";
import { rosterDataListState } from "@/lib/roster-data-url-state";

const fields = (opts = {}) => rosterDataFilterFields(id, "id", opts);

describe("Roster Data's filter fields", () => {
  test("are the declaration's fields, in its order", () => {
    expect(fields().map((f) => f.key)).toEqual(Object.keys(ROSTER_FILTER_SPEC));
  });

  test("Periode offers the months it is given, labelled", () => {
    const period = fields({ periods: ["2026-12", "2026-11"] })[1]!;
    expect(period.options).toEqual([
      { value: "2026-12", label: "Desember 2026" },
      { value: "2026-11", label: "November 2026" },
    ]);
    expect(rosterMonthLabel("2026-07-01", "en")).toBe("July 2026");
  });

  test("a scoped caller's Departemen is hidden", () => {
    expect(fields({ scoped: true })[0]!.hidden).toBe(true);
    expect(fields()[0]!.hidden).toBeUndefined();
  });

  test("Status is always a pill: Aktif at its default, Semua after status=all", () => {
    const pills = (q: string) =>
      appliedFilters(
        fields(),
        rosterDataListState.parse(new URLSearchParams(q)).filters
      );
    expect(pills("").map((p) => [p.field.key, p.isDefault])).toEqual([
      ["status", true],
    ]);
    expect(pills("status=all")[0]!.filter).toEqual({ type: "all" });
    expect(pills("status=in.arsip")[0]!.isDefault).toBe(false);
  });
});
