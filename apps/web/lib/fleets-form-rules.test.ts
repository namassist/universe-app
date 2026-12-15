import { describe, expect, test } from "bun:test";

import {
  addFleetHref,
  apiFieldErrors,
  editFleetHref,
  EMPTY_FLEET_FORM,
  firstInvalidFleetField,
  fleetBody,
  fleetFieldOrder,
  fleetFormOf,
  importFleetHref,
  rideGroups,
  rideUnitIds,
  safeReturnTo,
  unitsHeldElsewhere,
  validateFleet,
  withLeaderRide,
  type FleetFormValues,
} from "@/lib/fleets-form-rules";

const valid: FleetFormValues = {
  ...EMPTY_FLEET_FORM,
  leaderUnitId: "ex",
  workArea: "PIT A",
  unitIds: ["dt1"],
};

const units = (n: number) => Array.from({ length: n }, (_, i) => `dt${i}`);

describe("field order", () => {
  test("is Leader, Lokasi, Unit, each unit's Angkutan, then Aktif", () => {
    expect(fleetFieldOrder(["ex", "dt1"])).toEqual([
      "leader",
      "workArea",
      "units",
      "ride:ex",
      "ride:dt1",
      "active",
    ]);
  });
});

describe("what is missing", () => {
  test("a new formation starts with no leader, no unit and switched on", () => {
    expect(EMPTY_FLEET_FORM).toEqual({
      leaderUnitId: "",
      workArea: "",
      unitIds: [],
      rides: {},
      active: true,
    });
  });

  test("leader, work area and a first member are required", () => {
    expect(validateFleet(EMPTY_FLEET_FORM)).toEqual({
      leader: "required",
      workArea: "required",
      units: "tooFew",
    });
  });

  test("a work area of spaces is no work area", () => {
    expect(validateFleet({ ...valid, workArea: "   " })).toEqual({
      workArea: "required",
    });
  });

  test("twenty members are allowed, twenty-one are not", () => {
    expect(validateFleet({ ...valid, unitIds: units(20) })).toEqual({});
    expect(validateFleet({ ...valid, unitIds: units(21) })).toEqual({
      units: "tooMany",
    });
  });
});

describe("the first invalid field", () => {
  test("follows the on-screen order, not the order errors were found", () => {
    expect(
      firstInvalidFleetField({ units: "tooFew", workArea: "required" }, [])
    ).toBe("workArea");
  });

  test("reaches a unit's ride in the order the units are listed", () => {
    expect(
      firstInvalidFleetField(
        { "ride:dt2": { message: "x" }, "ride:dt1": { message: "y" } },
        ["ex", "dt1", "dt2"]
      )
    ).toBe("ride:dt1");
  });

  test("skips a field that cannot take focus, and answers null for none", () => {
    expect(
      firstInvalidFleetField(
        { leader: "required", workArea: "required" },
        [],
        (key) => key !== "leader"
      )
    ).toBe("workArea");
    expect(firstInvalidFleetField({}, ["ex"])).toBeNull();
  });
});

describe("the list address a page returns to", () => {
  test("is the fleet list as it was left, query and all", () => {
    expect(safeReturnTo("/fleet-setting?q=DT4027&page=2")).toBe(
      "/fleet-setting?q=DT4027&page=2"
    );
    expect(safeReturnTo("/fleet-setting")).toBe("/fleet-setting");
  });

  test("is the bare list for anything that is not exactly that path", () => {
    for (const raw of [
      "https://evil.example/fleet-setting",
      "//evil.example/fleet-setting",
      "/fleet-setting/new",
      "/fleet-settings",
      "/database-unit",
      "/fleet-setting/../users",
      "/\\evil.example",
      "",
      undefined,
      ["/fleet-setting?q=a"],
    ])
      expect(safeReturnTo(raw)).toBe("/fleet-setting");
  });

  test("is carried by the add, edit and import pages' addresses", () => {
    const list = "/fleet-setting?q=DT&page=2";
    const carried = "returnTo=%2Ffleet-setting%3Fq%3DDT%26page%3D2";
    expect(addFleetHref(list)).toBe(`/fleet-setting/new?${carried}`);
    expect(editFleetHref("f-1", list)).toBe(
      `/fleet-setting/f-1/edit?${carried}`
    );
    expect(importFleetHref(list)).toBe(`/fleet-setting/import?${carried}`);
  });
});

describe("units another formation holds", () => {
  const formations = [
    { id: "f1", leaderUnitId: "ex1", unitIds: ["dt1", "dt2"] },
    { id: "f2", leaderUnitId: "ex2", unitIds: ["dt3"] },
  ];

  test("are every other formation's leader and members", () => {
    expect([...unitsHeldElsewhere(formations)].sort()).toEqual([
      "dt1",
      "dt2",
      "dt3",
      "ex1",
      "ex2",
    ]);
  });

  test("never include the formation being edited", () => {
    expect([...unitsHeldElsewhere(formations, "f1")].sort()).toEqual([
      "dt3",
      "ex2",
    ]);
  });
});

/** A formation as the one-formation read answers it. */
const record = {
  leaderUnitId: "ex",
  leaderTransportUnitId: "bus1",
  workArea: "PIT A",
  units: [
    { id: "dt1", transportUnitId: "bus2" },
    { id: "dt2", transportUnitId: null },
  ],
  active: false,
};

describe("the form of a saved formation", () => {
  test("holds its leader, members and each unit's ride, the leader's included", () => {
    expect(fleetFormOf(record)).toEqual({
      leaderUnitId: "ex",
      workArea: "PIT A",
      unitIds: ["dt1", "dt2"],
      rides: { ex: "bus1", dt1: "bus2", dt2: "" },
      active: false,
    });
  });
});

describe("rides", () => {
  test("are listed for the leader first, then each member, once each", () => {
    expect(
      rideUnitIds({ ...valid, leaderUnitId: "ex", unitIds: ["dt1", "ex"] })
    ).toEqual(["ex", "dt1"]);
    expect(
      rideUnitIds({ ...valid, leaderUnitId: "", unitIds: ["dt1"] })
    ).toEqual(["dt1"]);
  });

  test("samakan semua gives every unit the leader's ride", () => {
    const values = {
      ...valid,
      unitIds: ["dt1", "dt2"],
      rides: { ex: "bus1", dt1: "bus2" },
    };
    expect(withLeaderRide(values).rides).toEqual({
      ex: "bus1",
      dt1: "bus1",
      dt2: "bus1",
    });
  });

  test("are offered from the vehicle types, grouped and by code", () => {
    const unit = (id: string, code: string, typeName: string) => ({
      id,
      code,
      typeName,
    });
    expect(
      rideGroups([
        unit("m", "MH1001", "Manhaul Truck"),
        unit("b2", "UD-BU08", "BUS"),
        unit("x", "EX8001", "EXCAVATOR"),
        unit("b1", "UD-BU07", " bus "),
      ])
    ).toEqual([
      {
        name: "BUS",
        units: [unit("b1", "UD-BU07", " bus "), unit("b2", "UD-BU08", "BUS")],
      },
      {
        name: "MANHAUL TRUCK",
        units: [unit("m", "MH1001", "Manhaul Truck")],
      },
    ]);
    expect(rideGroups([unit("x", "EX8001", "EXCAVATOR")])).toEqual([]);
  });
});

describe("what is saved", () => {
  test("is the formation with a ride for every unit on the form, none as null", () => {
    expect(
      fleetBody({
        leaderUnitId: "ex",
        workArea: "  PIT A ",
        unitIds: ["dt1"],
        // dt9 was unticked: its ride is not the formation's to write any more.
        rides: { ex: "bus1", dt9: "bus2" },
        active: true,
      })
    ).toEqual({
      leaderUnitId: "ex",
      workArea: "PIT A",
      unitIds: ["dt1"],
      active: true,
      transports: { ex: "bus1", dt1: null },
    });
  });
});

describe("where an API refusal belongs", () => {
  test("a validation issue lands on the field it names", () => {
    expect(
      apiFieldErrors({
        status: 422,
        value: {
          code: "validation_failed",
          message: "Isian tidak valid",
          issues: [{ field: "workArea", message: "Terlalu panjang" }],
        },
      })
    ).toEqual({
      fieldErrors: { workArea: { message: "Terlalu panjang" } },
      formError: null,
    });
  });

  test("a 409 for a unit taken meanwhile lands on the picker that chose it", () => {
    const conflict = (code: string) =>
      apiFieldErrors({ status: 409, value: { code, message: "x" } });
    expect(conflict("fleet_exists")).toEqual({
      fieldErrors: { leader: "taken" },
      formError: null,
    });
    expect(conflict("unit_in_fleet")).toEqual({
      fieldErrors: { units: "taken" },
      formError: null,
    });
  });

  const refusal = (value: Record<string, unknown>) =>
    apiFieldErrors({ status: 422, value });
  const onField = (field: string, message: string) => ({
    fieldErrors: { [field]: { message } },
    formError: null,
  });

  test("a refused leader on Leader, in the API's words", () => {
    for (const code of ["leader_is_member", "leader_in_fleet"])
      expect(
        refusal({ code, field: "leaderUnitId", message: "ditolak" })
      ).toEqual(onField("leader", "ditolak"));
  });

  test("refused members on Unit, naming the units", () => {
    for (const code of [
      "members_in_fleet",
      "members_lead_fleet",
      "members_out_of_bounds",
    ])
      expect(
        refusal({ code, field: "unitIds", message: "Unit DT1, DT2 ditolak" })
      ).toEqual(onField("units", "Unit DT1, DT2 ditolak"));
  });

  test("a ride that is no vehicle on that unit's Angkutan", () => {
    expect(
      refusal({
        code: "ride_not_vehicle",
        field: "transports",
        unitId: "dt1",
        message: "Unit EX9 bukan BUS atau MANHAUL TRUCK",
      })
    ).toEqual(onField("ride:dt1", "Unit EX9 bukan BUS atau MANHAUL TRUCK"));
  });

  test("a unit gone from master is said as a whole", () => {
    for (const [code, field] of [
      ["leader_not_found", "leaderUnitId"],
      ["members_not_found", "unitIds"],
      ["ride_not_found", "transports"],
    ])
      expect(
        refusal({ code, field, unitId: "dt1", message: "tidak ada" })
      ).toEqual({ fieldErrors: {}, formError: { message: "tidak ada" } });
  });

  test("so is anything else that names no field", () => {
    expect(
      refusal({ code: "validation_failed", message: "Isian ditolak" })
    ).toEqual({ fieldErrors: {}, formError: { message: "Isian ditolak" } });
    expect(refusal({ code: "ride_not_vehicle", message: "x" })).toEqual({
      fieldErrors: {},
      formError: { message: "x" },
    });
    expect(apiFieldErrors(new TypeError("Failed to fetch"))).toEqual({
      fieldErrors: {},
      formError: { message: null },
    });
  });
});
