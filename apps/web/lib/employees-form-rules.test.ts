import { describe, expect, test } from "bun:test";

import {
  addEmployeeHref,
  apiFieldErrors,
  firstInvalidField,
  nextEmployeeForm,
  pickerOptions,
  safeReturnTo,
  validateFields,
  type FormValues,
} from "@/lib/employees-form-rules";

const valid: FormValues = {
  nama: "Budi",
  nik: "123456789",
  email: "",
  companyId: "c1",
  departmentId: "d1",
  positionId: "p1",
};
const full = {
  isNew: true,
  scoped: false,
  effective: { companyId: "", departmentId: "" },
};

describe("validateFields", () => {
  test("a complete form has no errors", () => {
    expect(validateFields(valid, full)).toEqual({});
  });

  test.each([
    ["nama", { nama: "  " }],
    ["nik", { nik: "" }],
    ["companyId", { companyId: "" }],
    ["departmentId", { departmentId: "" }],
    ["positionId", { positionId: "" }],
  ] as const)("%s is required", (field, patch) => {
    expect(validateFields({ ...valid, ...patch }, full)).toEqual({
      [field]: "required",
    });
  });

  test("NIK is not required when editing", () => {
    expect(
      validateFields({ ...valid, nik: "" }, { ...full, isNew: false })
    ).toEqual({});
  });

  test("email may be empty but must be a company address", () => {
    expect(validateFields({ ...valid, email: "budi@gmail.com" }, full)).toEqual(
      {
        email: "email",
      }
    );
    expect(validateFields({ ...valid, email: "budi@" }, full)).toEqual({
      email: "email",
    });
    expect(
      validateFields({ ...valid, email: "budi@ungguldinamika.co.id" }, full)
        .email
    ).toBeUndefined();
  });

  test("a scoped caller's company and department come from their own record", () => {
    const empty = { ...valid, companyId: "", departmentId: "" };
    expect(
      validateFields(empty, {
        isNew: true,
        scoped: true,
        effective: { companyId: "c9", departmentId: "d9" },
      })
    ).toEqual({});
    // Own record not known yet: the editable (empty) fields do not count.
    expect(
      validateFields(valid, {
        isNew: true,
        scoped: true,
        effective: { companyId: "", departmentId: "" },
      })
    ).toEqual({ companyId: "required", departmentId: "required" });
  });
});

describe("apiFieldErrors", () => {
  const unprocessable = (issues: { field: string; message: string }[]) => ({
    status: 422,
    value: {
      code: "validation_failed",
      message: "Request failed validation",
      issues,
    },
  });

  test("422 issues land on the field they name", () => {
    const r = apiFieldErrors(
      unprocessable([
        {
          field: "name",
          message: "Expected string length greater or equal to 1",
        },
        { field: "companyId", message: "bad company" },
        { field: "email", message: "bad email" },
      ])
    );
    expect(r.formError).toBeNull();
    expect(r.fieldErrors).toEqual({
      nama: { message: "Expected string length greater or equal to 1" },
      companyId: { message: "bad company" },
      email: { message: "bad email" },
    });
  });

  test("an issue on a field the form does not render is form-level", () => {
    const r = apiFieldErrors(
      unprocessable([{ field: "skillIds", message: "nope" }])
    );
    expect(r.fieldErrors).toEqual({});
    expect(r.formError).toEqual({ message: "Request failed validation" });
  });

  test("mapped and unmapped issues together keep both", () => {
    const r = apiFieldErrors(
      unprocessable([
        { field: "nik", message: "bad" },
        { field: "skillIds/0", message: "nope" },
      ])
    );
    expect(Object.keys(r.fieldErrors)).toEqual(["nik"]);
    expect(r.formError).not.toBeNull();
  });

  test("409 employee_exists goes to NIK", () => {
    const r = apiFieldErrors({
      status: 409,
      value: { code: "employee_exists", message: "NIK 1 sudah terdaftar" },
    });
    expect(r).toEqual({ fieldErrors: { nik: "taken" }, formError: null });
  });

  test("403 and 5xx are form-level, with the API's message", () => {
    for (const status of [403, 500, 503]) {
      const r = apiFieldErrors({
        status,
        value: { code: "x", message: "denied" },
      });
      expect(r).toEqual({ fieldErrors: {}, formError: { message: "denied" } });
    }
  });

  test("a network failure is form-level without a message", () => {
    expect(apiFieldErrors(new TypeError("Failed to fetch"))).toEqual({
      fieldErrors: {},
      formError: { message: null },
    });
    // Eden wraps a failed fetch as a 500-ish error whose value is an Error.
    expect(
      apiFieldErrors({ status: 500, value: new TypeError("Failed to fetch") })
    ).toEqual({ fieldErrors: {}, formError: { message: null } });
    expect(apiFieldErrors(undefined).formError).toEqual({ message: null });
  });
});

describe("firstInvalidField", () => {
  test("follows the on-screen order, not the order of the errors", () => {
    expect(
      firstInvalidField({
        positionId: "required",
        email: "email",
        companyId: "required",
      })
    ).toBe("email");
    expect(
      firstInvalidField({ positionId: "required", departmentId: "required" })
    ).toBe("departmentId");
    expect(firstInvalidField({ nik: "taken", nama: "required" })).toBe("nama");
  });

  test("no errors, no field", () => {
    expect(firstInvalidField({})).toBeNull();
  });
});

describe("pickerOptions", () => {
  const active = [
    { id: "a", name: "Alpha" },
    { id: "b", name: "Beta" },
  ];

  test("offers the active entries as value/label pairs", () => {
    expect(pickerOptions(active).options).toEqual([
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
    ]);
  });

  test("labels an active choice from the list", () => {
    expect(
      pickerOptions(active, "b", { id: "b", name: "Old" }).valueLabel
    ).toBe("Beta");
  });

  test("a retired entry the record holds keeps its name but is not offered", () => {
    const r = pickerOptions(active, "gone", { id: "gone", name: "Retired" });
    expect(r.valueLabel).toBe("Retired");
    expect(r.options.map((o) => o.value)).toEqual(["a", "b"]);
  });

  test("a held name is not applied to a different choice", () => {
    expect(
      pickerOptions(active, "z", { id: "gone", name: "Retired" }).valueLabel
    ).toBeUndefined();
  });
});

describe("safeReturnTo", () => {
  test.each([
    ["/employees", "/employees"],
    ["/employees?q=budi", "/employees?q=budi"],
    [
      "/employees?q=a%20b&departmentId=d1&status=aktif&page=3&pageSize=25",
      "/employees?q=a%20b&departmentId=d1&status=aktif&page=3&pageSize=25",
    ],
    ["/employees?", "/employees"],
    ["/employees#top", "/employees"],
  ])("accepts %s", (raw, expected) => {
    expect(safeReturnTo(raw)).toBe(expected);
  });

  test.each([
    ["absolute URL", "https://evil.example/employees"],
    ["protocol-relative", "//evil.example/employees"],
    ["protocol-relative via backslash", "/\\evil.example"],
    ["backslash after path", "/employees\\..\\x"],
    ["javascript scheme", "javascript:alert(1)"],
    ["foreign app path", "/roster"],
    ["a sub-page of the register", "/employees/new"],
    ["a path that only starts with the register's", "/employeesx"],
    ["dot segments", "/employees/../roster"],
    ["relative", "employees"],
    ["control characters", "/employees?q=a\nb"],
    ["empty", ""],
    ["not a string", 42],
    ["missing", undefined],
    ["a repeated param (array)", ["/employees", "/roster"]],
  ])("falls back to /employees for %s", (_label, raw) => {
    expect(safeReturnTo(raw)).toBe("/employees");
  });
});

describe("addEmployeeHref", () => {
  test("carries the register's URL, encoded, as returnTo", () => {
    const href = addEmployeeHref("/employees?q=a&page=2");
    expect(href).toBe(
      "/employees/new?returnTo=%2Femployees%3Fq%3Da%26page%3D2"
    );
    const returnTo = new URL(href, "http://x").searchParams.get("returnTo");
    expect(safeReturnTo(returnTo)).toBe("/employees?q=a&page=2");
  });

  test("a bare register carries just its path", () => {
    expect(addEmployeeHref("/employees")).toBe(
      "/employees/new?returnTo=%2Femployees"
    );
  });
});

describe("nextEmployeeForm", () => {
  const blank = {
    nama: "",
    nik: "",
    companyId: "",
    departmentId: "",
    status: "aktif",
    phone: "",
  };
  const saved = {
    nama: "Budi",
    nik: "123",
    companyId: "c1",
    departmentId: "d1",
    status: "cuti",
    phone: "0812",
  };

  test("keeps Company and Department and nothing else", () => {
    expect(nextEmployeeForm(saved, blank)).toEqual({
      ...blank,
      companyId: "c1",
      departmentId: "d1",
    });
  });

  test("status goes back to the blank form's default", () => {
    expect(nextEmployeeForm(saved, blank).status).toBe("aktif");
  });

  test("does not alias or mutate its inputs", () => {
    const next = nextEmployeeForm(saved, blank);
    expect(next).not.toBe(blank);
    expect(blank.companyId).toBe("");
    expect(saved.nama).toBe("Budi");
  });
});

describe("firstInvalidField with a focusable filter", () => {
  test("skips fields that cannot take focus", () => {
    const errors = { companyId: "required", positionId: "required" } as const;
    expect(firstInvalidField(errors, (key) => key !== "companyId")).toBe(
      "positionId"
    );
  });

  test("is null when every invalid field is disabled", () => {
    expect(firstInvalidField({ nik: "taken" }, () => false)).toBeNull();
  });
});
