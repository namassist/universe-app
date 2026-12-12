import { describe, expect, test } from "bun:test";

import {
  addRoleHref,
  apiFieldErrors,
  editRoleHref,
  EMPTY_ROLE_FORM,
  FIELD_ORDER,
  firstInvalidField,
  roleBody,
  roleFormValues,
  safeReturnTo,
  validateFields,
  type RoleFormValues,
} from "@/lib/roles-form-rules";

const valid: RoleFormValues = { ...EMPTY_ROLE_FORM, name: "Admin Roster" };

describe("field order", () => {
  test("is the on-screen order", () => {
    expect(FIELD_ORDER).toEqual(["name", "description", "scope"]);
  });
});

describe("validateFields", () => {
  test("a named role has no errors; description and permissions are optional", () => {
    expect(validateFields(valid)).toEqual({});
  });

  test("a missing or blank name is required", () => {
    expect(validateFields(EMPTY_ROLE_FORM)).toEqual({ name: "required" });
    expect(validateFields({ ...valid, name: "   " })).toEqual({
      name: "required",
    });
  });
});

describe("apiFieldErrors", () => {
  test("a 422 role_name_comma lands on the name, in the API's words", () => {
    expect(
      apiFieldErrors({
        status: 422,
        value: {
          code: "role_name_comma",
          message: "Nama role tidak boleh mengandung koma",
        },
      })
    ).toEqual({
      fieldErrors: {
        name: { message: "Nama role tidak boleh mengandung koma" },
      },
      formError: null,
    });
  });

  test("a 409 role_exists lands on the name", () => {
    expect(
      apiFieldErrors({
        status: 409,
        value: { code: "role_exists", message: 'Role "X" sudah ada' },
      })
    ).toEqual({ fieldErrors: { name: "taken" }, formError: null });
  });

  test("a 409 scope_unsatisfiable lands on Lingkup, in the API's words", () => {
    expect(
      apiFieldErrors({
        status: 409,
        value: {
          code: "scope_unsatisfiable",
          message: 'Lingkup "dept" memerlukan NIK; 2 akun tidak memilikinya',
          holders: [{ id: "u1", name: "A" }],
        },
      })
    ).toEqual({
      fieldErrors: {
        scope: {
          message: 'Lingkup "dept" memerlukan NIK; 2 akun tidak memilikinya',
        },
      },
      formError: null,
    });
  });

  test("a 422 validation_failed lands on each field it names", () => {
    const { fieldErrors, formError } = apiFieldErrors({
      status: 422,
      value: {
        code: "validation_failed",
        message: "x",
        issues: [{ field: "name", message: "Wajib" }],
      },
    });
    expect(fieldErrors).toEqual({ name: { message: "Wajib" } });
    expect(formError).toBeNull();
  });

  test("an unknown menu is a toast, with no field marked", () => {
    expect(
      apiFieldErrors({
        status: 422,
        value: {
          code: "unknown_menu_slug",
          message: "Menu tidak dikenal: x",
        },
      })
    ).toEqual({
      fieldErrors: {},
      formError: { message: "Menu tidak dikenal: x" },
    });
  });

  test("an issue on a field the form does not render is a toast", () => {
    const { fieldErrors, formError } = apiFieldErrors({
      status: 422,
      value: {
        code: "validation_failed",
        message: "Aneh",
        issues: [{ field: "permissions/foo", message: "Aneh" }],
      },
    });
    expect(fieldErrors).toEqual({});
    expect(formError).toEqual({ message: "Aneh" });
  });

  test("403, 5xx and a network failure are form-level", () => {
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
    expect(firstInvalidField({ scope: "taken", name: "required" })).toBe(
      "name"
    );
  });

  test("is null without errors and skips fields that cannot take focus", () => {
    expect(firstInvalidField({})).toBeNull();
    expect(
      firstInvalidField(
        { name: "required", scope: { message: "x" } },
        (k) => k !== "name"
      )
    ).toBe("scope");
  });
});

describe("the form and the record", () => {
  test("a blank form is scope self with every menu at none", () => {
    expect(EMPTY_ROLE_FORM.scope).toBe("self");
    expect(
      Object.values(EMPTY_ROLE_FORM.perms).every((p) => p === "none")
    ).toBe(true);
  });

  test("a record fills the form, every menu present", () => {
    const values = roleFormValues({
      name: "Pengawas",
      description: "d",
      scope: "dept",
      permissions: { employees: "manage", report: "view" },
    });
    expect(values.name).toBe("Pengawas");
    expect(values.scope).toBe("dept");
    expect(values.perms.employees).toBe("manage");
    expect(values.perms.report).toBe("view");
    expect(values.perms.users).toBe("none");
  });

  test("the body trims, and holds only real grants", () => {
    expect(
      roleBody({
        name: "  Pengawas ",
        description: " d ",
        scope: "dept",
        perms: { ...EMPTY_ROLE_FORM.perms, employees: "manage" },
      })
    ).toEqual({
      name: "Pengawas",
      description: "d",
      scope: "dept",
      permissions: { employees: "manage" },
    });
  });
});

describe("returning to the list", () => {
  test("accepts the list path with its query, drops anything else", () => {
    expect(safeReturnTo("/roles?scope=in.all&page=2")).toBe(
      "/roles?scope=in.all&page=2"
    );
    expect(safeReturnTo("https://evil.test/roles")).toBe("/roles");
    expect(safeReturnTo("/users")).toBe("/roles");
    expect(safeReturnTo(undefined)).toBe("/roles");
  });

  test("the add and edit hrefs carry the list view", () => {
    expect(addRoleHref("/roles?page=2")).toBe(
      "/roles/new?returnTo=%2Froles%3Fpage%3D2"
    );
    expect(editRoleHref("abc", "/roles?page=2")).toBe(
      "/roles/abc/edit?returnTo=%2Froles%3Fpage%3D2"
    );
  });
});
