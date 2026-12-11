import { describe, expect, test } from "bun:test";

import {
  addUnitHref,
  apiFieldErrors,
  editUnitHref,
  EMPTY_UNIT_FORM,
  FIELD_ORDER,
  firstInvalidField,
  nextUnitForm,
  safeReturnTo,
  validateFields,
  type UnitFormValues,
} from "@/lib/units-form-rules";

const valid: UnitFormValues = {
  ...EMPTY_UNIT_FORM,
  code: "DT-01",
  classId: "c1",
  typeId: "t1",
  modelId: "m1",
  brandId: "b1",
};

describe("field order", () => {
  test("is the on-screen order", () => {
    expect(FIELD_ORDER).toEqual([
      "code",
      "classId",
      "typeId",
      "modelId",
      "brandId",
      "simperCodeId",
      "departmentId",
      "serial",
      "engineBrand",
      "description",
    ]);
  });
});

describe("validateFields", () => {
  test("a complete form has no errors", () => {
    expect(validateFields(valid)).toEqual({});
  });

  test("the blank form lacks the five required fields, in order", () => {
    const errors = validateFields(EMPTY_UNIT_FORM);
    expect(Object.keys(errors)).toEqual([
      "code",
      "classId",
      "typeId",
      "modelId",
      "brandId",
    ]);
    expect(Object.values(errors).every((e) => e === "required")).toBe(true);
  });

  test.each([
    ["code", { code: "   " }],
    ["classId", { classId: "" }],
    ["typeId", { typeId: "" }],
    ["modelId", { modelId: "" }],
    ["brandId", { brandId: "" }],
  ] as const)("%s is required", (field, patch) => {
    expect(validateFields({ ...valid, ...patch })).toEqual({
      [field]: "required",
    });
  });

  test("SIMPER code and department are optional", () => {
    expect(
      validateFields({ ...valid, simperCodeId: "", departmentId: "" })
    ).toEqual({});
  });
});

describe("apiFieldErrors", () => {
  test("a 409 duplicate code lands on Kode", () => {
    expect(
      apiFieldErrors({
        status: 409,
        value: { code: "unit_exists", message: "Unit DT-01 sudah terdaftar" },
      })
    ).toEqual({ fieldErrors: { code: "taken" }, formError: null });
  });

  test("a 422 lands on each field it names", () => {
    const { fieldErrors, formError } = apiFieldErrors({
      status: 422,
      value: {
        code: "validation_failed",
        message: "x",
        issues: [
          { field: "modelId", message: "Model unit tidak ditemukan" },
          { field: "departmentId", message: "Departemen tidak ditemukan" },
        ],
      },
    });
    expect(fieldErrors).toEqual({
      modelId: { message: "Model unit tidak ditemukan" },
      departmentId: { message: "Departemen tidak ditemukan" },
    });
    expect(formError).toBeNull();
  });

  test("an issue on a field the form does not render is a toast", () => {
    const { fieldErrors, formError } = apiFieldErrors({
      status: 422,
      value: {
        code: "validation_failed",
        message: "Aneh",
        issues: [{ field: "nope", message: "Aneh" }],
      },
    });
    expect(fieldErrors).toEqual({});
    expect(formError).toEqual({ message: "Aneh" });
  });

  test("403, 5xx and a thrown network error are form-level", () => {
    expect(
      apiFieldErrors({
        status: 403,
        value: { code: "forbidden", message: "No" },
      }).formError
    ).toEqual({ message: "No" });
    expect(apiFieldErrors({ status: 500, value: null }).formError).toEqual({
      message: null,
    });
    expect(apiFieldErrors(new TypeError("Failed to fetch")).formError).toEqual({
      message: null,
    });
  });
});

describe("firstInvalidField", () => {
  test("is the first in on-screen order, not insertion order", () => {
    expect(
      firstInvalidField({ brandId: "required", classId: "required" })
    ).toBe("classId");
  });

  test("is null without errors and skips fields that cannot take focus", () => {
    expect(firstInvalidField({})).toBeNull();
    expect(
      firstInvalidField(
        { code: "required", typeId: "required" },
        (k) => k !== "code"
      )
    ).toBe("typeId");
  });
});

describe("nextUnitForm", () => {
  const saved: UnitFormValues = {
    code: "DT-01",
    classId: "c1",
    typeId: "t1",
    modelId: "m1",
    brandId: "b1",
    simperCodeId: "s1",
    departmentId: "d1",
    serial: "SN-1",
    engineBrand: "Cummins",
    description: "first of the batch",
    ftw: true,
    active: false,
  };

  test("keeps catalogue choices, SIMPER code, department and engine brand", () => {
    const next = nextUnitForm(saved);
    expect(next.classId).toBe("c1");
    expect(next.typeId).toBe("t1");
    expect(next.modelId).toBe("m1");
    expect(next.brandId).toBe("b1");
    expect(next.simperCodeId).toBe("s1");
    expect(next.departmentId).toBe("d1");
    expect(next.engineBrand).toBe("Cummins");
  });

  test("clears code, serial and description, FTW off, active on", () => {
    const next = nextUnitForm(saved);
    expect(next.code).toBe("");
    expect(next.serial).toBe("");
    expect(next.description).toBe("");
    expect(next.ftw).toBe(false);
    expect(next.active).toBe(true);
  });

  test("keeps a blank department (Global) blank", () => {
    expect(nextUnitForm({ ...saved, departmentId: "" }).departmentId).toBe("");
  });
});

describe("returning to the register", () => {
  test("accepts the register path with its query", () => {
    expect(safeReturnTo("/database-unit?q=dt&page=2")).toBe(
      "/database-unit?q=dt&page=2"
    );
  });

  test.each([
    undefined,
    ["/database-unit"],
    "https://evil.example/database-unit",
    "//evil.example",
    "/employees",
    "/database-unit/new",
    "/database-unit\\x",
  ])("falls back to the bare register for %p", (raw) => {
    expect(safeReturnTo(raw)).toBe("/database-unit");
  });

  test("the add and edit links carry the register view", () => {
    const here = "/database-unit?q=dt&page=2";
    expect(addUnitHref(here)).toBe(
      `/database-unit/new?returnTo=${encodeURIComponent(here)}`
    );
    expect(editUnitHref("DT 01/x", here)).toBe(
      `/database-unit/DT%2001%2Fx/edit?returnTo=${encodeURIComponent(here)}`
    );
  });
});
