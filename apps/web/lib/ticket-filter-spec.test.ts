import { describe, expect, test } from "bun:test";

import {
  parseFilters,
  serializeFilters,
  TICKET_FILTER_SPEC,
  TICKET_SORT_SPEC,
  TICKET_STATUS_RANK,
  TICKET_STATUSES,
} from "@universe/contracts";

const parse = (query: Record<string, string>) =>
  parseFilters(TICKET_FILTER_SPEC, (name) => query[name]);

describe("the Tiket filter declaration", () => {
  test("every field is read once, in the menu's order", () => {
    expect(Object.keys(TICKET_FILTER_SPEC)).toEqual([
      "date",
      "department",
      "role",
      "shift",
      "status",
      "printer",
    ]);
  });

  test("any of and none of parse on every choice field", () => {
    const f = parse({
      department: "in.a,b",
      shift: "notin.night",
      status: "in.failed,dry",
      printer: "in.p1",
    });
    expect(f.department).toEqual({
      type: "choice",
      operator: "in",
      values: ["a", "b"],
    });
    expect(f.shift).toMatchObject({ operator: "notin" });
    expect(f.status).toMatchObject({ values: ["failed", "dry"] });
    expect(f.printer).toMatchObject({ values: ["p1"] });
  });

  test("empty is read on Tipe only: a slip printed before the line existed has none", () => {
    const f = parse({
      role: "empty",
      department: "empty",
      shift: "notempty",
      status: "empty",
    });
    expect(f.role).toMatchObject({ operator: "empty" });
    expect(f.department).toBeUndefined();
    expect(f.shift).toBeUndefined();
    expect(f.status).toBeUndefined();
  });

  test("Tanggal is always applied, today by default; Shift has no default", () => {
    const f = parse({});
    expect(f.date).toMatchObject({ type: "date", operator: "today" });
    expect(f.shift).toBeUndefined();
  });

  test("a malformed value is dropped on its own; Tanggal keeps its default", () => {
    const f = parse({
      department: "nonsense",
      date: "between.2026-01-01,2026-12-10",
    });
    expect(f.department).toBeUndefined();
    expect(f.date).toMatchObject({ operator: "today" });
  });

  test("a filter round-trips and the default is not written", () => {
    const f = parse({ role: "in.spare", status: "notin.printed" });
    expect(serializeFilters(TICKET_FILTER_SPEC, f)).toEqual([
      ["role", "in.spare"],
      ["status", "notin.printed"],
    ]);
  });

  test("Jam is the one sortable column, newest first", () => {
    expect(TICKET_SORT_SPEC).toEqual({ at: { first: "desc" } });
  });
});

describe("the status order", () => {
  test("failed first, then dry, then printed", () => {
    expect(
      [...TICKET_STATUSES].sort(
        (a, b) => TICKET_STATUS_RANK[a] - TICKET_STATUS_RANK[b]
      )
    ).toEqual(["failed", "dry", "printed"]);
  });
});
