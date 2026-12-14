import { describe, expect, test } from "bun:test";

import { attendanceListState } from "@/lib/attendance-url-state";
import { dateRangeError, pillItems } from "@/lib/filters";
import { en } from "@/lib/i18n/en";
import { id } from "@/lib/i18n/id";

import {
  attendanceFilterFields,
  attendanceStatusLabels,
  rosterNow,
  rosterRaw,
} from "./attendance-filters";

const fields = (withNow = false) =>
  attendanceFilterFields(id, { today: "2026-12-14", now: "D", withNow });
const pills = (query: string, withNow = true) =>
  pillItems(
    fields(withNow),
    attendanceListState.parse(new URLSearchParams(query)).filters
  );

describe("Attendance's pills", () => {
  test("Tanggal and Roster are always shown, Roster marked as now", () => {
    const [date, roster] = pills("");
    expect(date!.parts.values).toEqual(["Hari ini"]);
    expect(date!.resettable).toBe(true);
    expect(roster!.parts.values).toEqual(["D · sekarang"]);
    expect(roster!.resettable).toBe(true);
  });

  test("roster=all reads as Semua, and a chosen shift as itself", () => {
    expect(pills("roster=all")[1]!.parts.values).toEqual(["Semua"]);
    expect(pills("roster=in.N")[1]!.parts.values).toEqual(["N — Shift malam"]);
  });

  test("the menu order is Tanggal, Roster, Status, Departemen, Jabatan, Perusahaan, Mesin", () => {
    expect(fields().map((f) => f.label)).toEqual([
      "Tanggal",
      "Roster",
      "Status",
      "Departemen",
      "Jabatan",
      "Perusahaan",
      "Mesin",
    ]);
  });

  test("the editor never offers the now option", () => {
    expect(
      fields(false)
        .find((f) => f.key === "roster")!
        .options!.map((o) => o.value)
    ).toEqual(["D", "N"]);
  });

  test("Status offers the five statuses in the glossary's words", () => {
    const status = fields().find((f) => f.key === "status")!;
    expect(status.options!.map((o) => o.label)).toEqual([
      "Tidak tap",
      "Terlambat",
      "Roster tidak cocok",
      "Tidak diketahui",
      "Tepat waktu",
    ]);
    expect(attendanceStatusLabels(en)["no-show"]).toBe("No-show");
    expect(attendanceStatusLabels(en)["off-roster"]).toBe("Off-roster tap");
    expect(attendanceStatusLabels(en).late).toBe("Late tap");
  });

  test("a range over 62 days is refused in the editor", () => {
    const date = fields().find((f) => f.key === "date")!;
    expect(
      dateRangeError(date, {
        operator: "between",
        value: "2026-01-01,2026-12-10",
      })
    ).toBe("Maksimal 62 hari");
  });

  test("a department-scoped caller is not offered Departemen", () => {
    const scoped = attendanceFilterFields(id, { scoped: true });
    expect(scoped.find((f) => f.key === "department")!.hidden).toBe(true);
    expect(
      fields().find((f) => f.key === "department")!.hidden
    ).toBeUndefined();
  });
});

describe("Roster's helpers", () => {
  test("rosterNow is D before noon and N from noon", () => {
    expect(rosterNow(new Date(2026, 11, 14, 11, 59))).toBe("D");
    expect(rosterNow(new Date(2026, 11, 14, 12, 0))).toBe("N");
  });

  test("both shifts chosen is Semua", () => {
    expect(rosterRaw("in", "D,N")).toBe("all");
    expect(rosterRaw("in", "N")).toBe("in.N");
    expect(rosterRaw("notin", "D,N")).toBe("notin.D,N");
  });

  test("the default's own value is dropped when a shift is chosen beside it", () => {
    expect(rosterRaw("in", "now,N")).toBe("in.N");
    expect(rosterRaw("notin", "now,D")).toBe("notin.D");
    expect(rosterRaw("in", "now,D,N")).toBe("all");
    expect(rosterRaw("in", "now")).toBe("in.now");
  });
});
