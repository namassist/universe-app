import { describe, expect, test } from "bun:test";

import {
  supportApiFieldErrors,
  supportFirstInvalid,
  supportRows,
  validateSupport,
} from "@/lib/support-form-rules";

describe("validateSupport", () => {
  test("a blank location is marked on that unit's row only", () => {
    expect(
      validateSupport([
        { unitId: "a", workArea: "Panel East", transportUnitId: null },
        { unitId: "b", workArea: "   ", transportUnitId: null },
        { unitId: "c", workArea: "", transportUnitId: "bus" },
      ])
    ).toEqual({ "area:b": "required", "area:c": "required" });
  });

  test("nothing picked is marked on the unit picker", () => {
    expect(validateSupport([])).toEqual({ units: "required" });
  });

  test("every row filled in has no errors", () => {
    expect(
      validateSupport([
        { unitId: "a", workArea: "Panel East", transportUnitId: null },
      ])
    ).toEqual({});
  });
});

describe("supportRows", () => {
  test("one row per unit in the order given, location trimmed, ride by id", () => {
    expect(
      supportRows(
        ["b", "a", "c"],
        { a: "  Panel East ", b: "Disposal" },
        { a: "UD-BU07", c: "GONE" },
        new Map([["UD-BU07", "bus-id"]])
      )
    ).toEqual([
      { unitId: "b", workArea: "Disposal", transportUnitId: null },
      { unitId: "a", workArea: "Panel East", transportUnitId: "bus-id" },
      // A ride the catalogue no longer has is none, not a broken reference.
      { unitId: "c", workArea: "", transportUnitId: null },
    ]);
  });
});

describe("supportApiFieldErrors", () => {
  const refusal = (value: object) => ({ status: 422, value });
  const invalid = (...fields: string[]) =>
    refusal({
      code: "validation_failed",
      message: "Request failed validation",
      issues: fields.map((field) => ({ field, message: `bad ${field}` })),
    });

  test("an issue on a row's location or ride lands on that row", () => {
    expect(
      supportApiFieldErrors(
        ["a", "b"],
        invalid("units/1/workArea", "units/0/transportUnitId")
      )
    ).toEqual({
      fieldErrors: {
        "area:b": { message: "bad units/1/workArea" },
        "ride:a": { message: "bad units/0/transportUnitId" },
      },
      formError: null,
    });
  });

  test("an issue on the list or a unit id lands on the unit picker", () => {
    for (const field of ["units", "units/0/unitId"])
      expect(supportApiFieldErrors(["a"], invalid(field))).toEqual({
        fieldErrors: { units: { message: `bad ${field}` } },
        formError: null,
      });
  });

  test("a refusal that names no field is form-level, in the API's words", () => {
    expect(
      supportApiFieldErrors(
        ["a"],
        refusal({
          code: "validation_failed",
          message: "Unit DT4027 sudah masuk sebuah fleet",
        })
      )
    ).toEqual({
      fieldErrors: {},
      formError: { message: "Unit DT4027 sudah masuk sebuah fleet" },
    });
  });

  test("a request that never arrived is form-level with no message", () => {
    expect(
      supportApiFieldErrors(["a"], new TypeError("Failed to fetch"))
    ).toEqual({ fieldErrors: {}, formError: { message: null } });
  });
});

describe("supportFirstInvalid", () => {
  test("the first row on screen wins, whatever order the errors came in", () => {
    expect(
      supportFirstInvalid(["b", "a"], {
        "area:a": "required",
        "area:b": "required",
      })
    ).toBe("area:b");
  });

  test("a row's location comes before its ride, the picker before all", () => {
    const errors = {
      "ride:a": { message: "x" },
      "area:a": "required",
    } as const;
    expect(supportFirstInvalid(["a"], errors)).toBe("area:a");
    expect(supportFirstInvalid(["a"], { ...errors, units: "required" })).toBe(
      "units"
    );
  });

  test("no error is null", () => {
    expect(supportFirstInvalid(["a"], {})).toBeNull();
  });
});
