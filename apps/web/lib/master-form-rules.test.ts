import { describe, expect, test } from "bun:test";

import {
  apiFieldErrors,
  firstInvalidField,
  formFieldsFor,
  validateEntry,
} from "@/lib/master-form-rules";

describe("formFieldsFor", () => {
  test("a department leads with its company, then name and description", () => {
    expect(formFieldsFor("departemen")).toEqual([
      "parent",
      "name",
      "description",
    ]);
  });

  test("a position adds the fleet flag after its description", () => {
    expect(formFieldsFor("jabatan")).toEqual([
      "parent",
      "name",
      "description",
      "fleet",
    ]);
  });

  test("a company has a code between name and description", () => {
    expect(formFieldsFor("perusahaan")).toEqual([
      "name",
      "code",
      "description",
    ]);
  });

  test("a unit type has a name and how it is drawn", () => {
    expect(formFieldsFor("jenis-unit")).toEqual(["name", "unitKind"]);
  });

  test("a plain catalogue has only a name", () => {
    expect(formFieldsFor("mess")).toEqual(["name"]);
  });
});

describe("validateEntry", () => {
  test("a blank name is required", () => {
    expect(
      validateEntry("mess", { name: "  ", parent: "" }, { isNew: true })
    ).toEqual({ name: "required" });
  });

  test("a new department needs its company", () => {
    expect(
      validateEntry("departemen", { name: "HRM", parent: "" }, { isNew: true })
    ).toEqual({ parent: "required" });
  });

  test("an edit is not asked for the parent it cannot change", () => {
    expect(
      validateEntry("jabatan", { name: "Op", parent: "" }, { isNew: false })
    ).toEqual({});
  });

  test("a catalogue without an owner never asks for one", () => {
    expect(
      validateEntry("simper", { name: "B2", parent: "" }, { isNew: true })
    ).toEqual({});
  });
});

describe("firstInvalidField", () => {
  test("follows the catalogue's on-screen order, parent first", () => {
    expect(
      firstInvalidField("departemen", { name: "required", parent: "required" })
    ).toBe("parent");
  });
});

describe("apiFieldErrors", () => {
  test("a 409 duplicate lands on the name field", () => {
    expect(
      apiFieldErrors("departemen", {
        status: 409,
        value: { code: "master_exists", message: "x" },
      })
    ).toEqual({ fieldErrors: { name: "taken" }, formError: null });
  });

  test("a 422 issue on companyId lands on the parent field", () => {
    expect(
      apiFieldErrors("departemen", {
        status: 422,
        value: {
          code: "validation_failed",
          message: "bad",
          issues: [{ field: "companyId", message: "bad id" }],
        },
      })
    ).toEqual({
      fieldErrors: { parent: { message: "bad id" } },
      formError: null,
    });
  });

  test("a 422 on a field this catalogue does not render is a toast", () => {
    const out = apiFieldErrors("mess", {
      status: 422,
      value: {
        code: "validation_failed",
        message: "bad",
        issues: [{ field: "code", message: "no" }],
      },
    });
    expect(out.fieldErrors).toEqual({});
    expect(out.formError).toEqual({ message: "bad" });
  });

  test("a 403 and a network failure belong to no field", () => {
    expect(
      apiFieldErrors("mess", {
        status: 403,
        value: { code: "forbidden", message: "no" },
      }).formError
    ).toEqual({ message: "no" });
    expect(apiFieldErrors("mess", new TypeError("Failed to fetch"))).toEqual({
      fieldErrors: {},
      formError: { message: null },
    });
  });
});
