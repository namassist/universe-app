import { describe, expect, test } from "bun:test";

import { attendanceListState } from "@/lib/attendance-url-state";
import { dateRangeError, pillItems } from "@/lib/filters";
import { en } from "@/lib/i18n/en";
import { id } from "@/lib/i18n/id";

import {
  attendanceFilterFields,
  attendanceStatusLabels,
  rosterRaw,
  rosterShownCode,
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

describe("the register pills", () => {
  const choices = {
    department: [
      { value: "d1", label: "Produksi" },
      { value: "d2", label: "Hauling" },
    ],
    position: [{ value: "p1", label: "Operator" }],
    company: [{ value: "c1", label: "PT Maju" }],
    machine: [
      { value: "m1", label: "Mesin Gerbang" },
      { value: "m2", label: "Mesin Kantor" },
    ],
  };
  const withChoices = (opts: { scoped?: boolean } = {}) =>
    attendanceFilterFields(id, {
      today: "2026-12-14",
      now: "D",
      choices,
      ...opts,
    });
  const field = (key: string, opts: { scoped?: boolean } = {}) =>
    withChoices(opts).find((f) => f.key === key)!;

  test("each offers its own choices, from the registers, any of and none of only", () => {
    for (const key of ["department", "position", "company", "machine"]) {
      const f = field(key);
      expect(f.type).toBe("choice");
      expect(f.options).toEqual(choices[key as keyof typeof choices]);
      expect(f.operators.map((o) => o.value)).toEqual(["in", "notin"]);
      expect(f.default).toBeUndefined();
    }
  });

  test("before the registers have loaded the pills exist with no choices", () => {
    for (const key of ["department", "position", "company", "machine"])
      expect(fields().find((f) => f.key === key)!.options).toEqual([]);
  });

  test("Jabatan, Perusahaan and Mesin are offered whoever asks; Departemen is hidden only when scoped", () => {
    for (const scoped of [false, true]) {
      for (const key of ["position", "company", "machine"])
        expect(field(key, { scoped }).hidden).toBeUndefined();
    }
    expect(field("department", { scoped: true }).hidden).toBe(true);
    expect(field("department").hidden).toBeUndefined();
  });

  test("a pill reads the chosen names, with its operator", () => {
    const shown = (query: string) =>
      pillItems(
        withChoices(),
        attendanceListState.parse(new URLSearchParams(query)).filters
      ).filter((p) => !["date", "roster"].includes(p.key));
    const [machine] = shown("machine=in.m1,m2");
    expect(machine!.key).toBe("machine");
    expect(machine!.operator).toBe("in");
    expect(machine!.parts.values).toEqual(["Mesin Gerbang", "Mesin Kantor"]);
    const [company] = shown("company=notin.c1");
    expect(company!.operator).toBe("notin");
    expect(company!.parts.values).toEqual(["PT Maju"]);
    expect(shown("department=in.d1&position=in.p1").map((p) => p.key)).toEqual([
      "department",
      "position",
    ]);
  });
});

describe("Roster's helpers", () => {
  /* "Now" is the site's clock, which the API reports as `deskShift`: the
     browser's own hours must never decide it. */
  test("the pill names the desk shift the API reported, not the browser's clock", () => {
    const named = (now?: "D" | "N") =>
      pillItems(
        attendanceFilterFields(id, { today: "2026-12-14", now, withNow: true }),
        attendanceListState.parse(new URLSearchParams("")).filters
      )[1]!.parts.values;
    expect(named("D")).toEqual(["D · sekarang"]);
    expect(named("N")).toEqual(["N · sekarang"]);
    // Before the first answer there is no shift to name: "sekarang" alone.
    expect(named(undefined)).toEqual(["Sekarang"]);
  });

  test("the empty state names the shifts the filter leaves, by its operator", () => {
    const shown = (query: string, desk: "D" | "N") =>
      rosterShownCode(
        attendanceListState.parse(new URLSearchParams(query)).filters.roster,
        desk
      );
    // The default, and "now" written out, are the desk shift.
    expect(shown("", "D")).toBe("D");
    expect(shown("roster=in.now", "N")).toBe("N");
    expect(shown("roster=in.N", "D")).toBe("N");
    // None of: the shift that is left, never the one that was excluded.
    expect(shown("roster=notin.D", "D")).toBe("N");
    expect(shown("roster=notin.N", "N")).toBe("D");
    expect(shown("roster=notin.now", "D")).toBe("N");
    expect(shown("roster=notin.now", "N")).toBe("D");
    // Both, or nothing usable (the API reads that as the default).
    expect(shown("roster=in.D,N", "D")).toBe("D, N");
    expect(shown("roster=notin.D,N", "D")).toBe("—");
    expect(shown("roster=in.X", "N")).toBe("N");
    expect(shown("roster=all", "D")).toBe("D, N");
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
