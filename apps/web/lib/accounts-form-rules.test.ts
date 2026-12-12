import { describe, expect, test } from "bun:test";

import {
  accountFormValues,
  addAccountHref,
  apiFieldErrors,
  editAccountHref,
  EMPTY_ACCOUNT_FORM,
  FIELD_ORDER,
  firstInvalidField,
  safeReturnTo,
  toggleRole,
  validateFields,
  type AccountFormValues,
} from "@/lib/accounts-form-rules";

const valid: AccountFormValues = {
  ...EMPTY_ACCOUNT_FORM,
  name: "Budi",
  email: "budi@example.test",
  roleIds: ["r1"],
  roleId: "r1",
};

describe("field order", () => {
  test("is the on-screen order", () => {
    expect(FIELD_ORDER).toEqual([
      "name",
      "email",
      "nik",
      "roleIds",
      "roleId",
      "active",
    ]);
  });
});

describe("the blank form", () => {
  test("starts with no role ticked and no default", () => {
    expect(EMPTY_ACCOUNT_FORM.roleIds).toEqual([]);
    expect(EMPTY_ACCOUNT_FORM.roleId).toBe("");
    expect(EMPTY_ACCOUNT_FORM.active).toBe(true);
  });
});

describe("validateFields", () => {
  test("a complete form has no errors", () => {
    expect(validateFields(valid)).toEqual({});
  });

  test("the blank form marks Nama, both identifiers and the roles, in order", () => {
    const errors = validateFields(EMPTY_ACCOUNT_FORM);
    expect(Object.keys(errors)).toEqual(["name", "email", "nik", "roleIds"]);
    expect(errors.name).toBe("required");
    expect(errors.roleIds).toBe("required");
  });

  test("whitespace is not a Nama", () => {
    expect(validateFields({ ...valid, name: "   " }).name).toBe("required");
  });

  test("Email and NIK both empty marks both; one is enough to clear them", () => {
    const both = validateFields({ ...valid, email: "  ", nik: "" });
    expect(both.email).toBe("identifier");
    expect(both.nik).toBe("identifier");
    expect(validateFields({ ...valid, email: "", nik: "503220421" })).toEqual(
      {}
    );
    expect(validateFields({ ...valid, email: "a@b.test", nik: "" })).toEqual(
      {}
    );
  });

  test("a default that is not among the ticked roles is marked", () => {
    expect(
      validateFields({ ...valid, roleIds: ["r1", "r2"], roleId: "r9" }).roleId
    ).toBe("required");
  });
});

describe("firstInvalidField", () => {
  test("is the first in on-screen order, not insertion order", () => {
    expect(firstInvalidField({ roleIds: "required", name: "required" })).toBe(
      "name"
    );
  });

  test("Email comes before NIK when both are empty", () => {
    expect(firstInvalidField(validateFields(EMPTY_ACCOUNT_FORM))).toBe("name");
    expect(
      firstInvalidField(validateFields({ ...valid, email: "", nik: "" }))
    ).toBe("email");
  });

  test("skips fields that cannot take focus and is null without errors", () => {
    expect(firstInvalidField({})).toBeNull();
    expect(
      firstInvalidField({ email: "taken", nik: "taken" }, (k) => k !== "email")
    ).toBe("nik");
  });
});

describe("apiFieldErrors", () => {
  const refusal = (status: number, code: string, message = "m") => ({
    status,
    value: { code, message },
  });

  test("email_taken (409) lands on Email", () => {
    expect(apiFieldErrors(refusal(409, "email_taken"))).toEqual({
      fieldErrors: { email: "taken" },
      formError: null,
    });
  });

  test("nik_taken (409) lands on NIK", () => {
    expect(apiFieldErrors(refusal(409, "nik_taken"))).toEqual({
      fieldErrors: { nik: "taken" },
      formError: null,
    });
  });

  test("nik_not_registered (422) lands on NIK with the API's words", () => {
    expect(
      apiFieldErrors(
        refusal(422, "nik_not_registered", "NIK 1 tidak terdaftar")
      )
    ).toEqual({
      fieldErrors: { nik: { message: "NIK 1 tidak terdaftar" } },
      formError: null,
    });
  });

  test("identifier_required (422) lands on Email and NIK", () => {
    const { fieldErrors, formError } = apiFieldErrors(
      refusal(422, "identifier_required", "needs one")
    );
    expect(fieldErrors).toEqual({
      email: { message: "needs one" },
      nik: { message: "needs one" },
    });
    expect(formError).toBeNull();
  });

  test("last_roles_admin (409) lands on the role group", () => {
    expect(
      apiFieldErrors(refusal(409, "last_roles_admin", "last one"))
    ).toEqual({
      fieldErrors: { roleIds: { message: "last one" } },
      formError: null,
    });
  });

  test("own_account (409) lands on Aktif", () => {
    expect(apiFieldErrors(refusal(409, "own_account", "not yours"))).toEqual({
      fieldErrors: { active: { message: "not yours" } },
      formError: null,
    });
  });

  test("a 422 issue lands on the field it names, roleIds on the group", () => {
    const body = {
      status: 422,
      value: {
        code: "validation_failed",
        message: "bad",
        issues: [
          { field: "email", message: "bukan email" },
          { field: "roleIds", message: "terlalu banyak" },
        ],
      },
    };
    expect(apiFieldErrors(body)).toEqual({
      fieldErrors: {
        email: { message: "bukan email" },
        roleIds: { message: "terlalu banyak" },
      },
      formError: null,
    });
  });

  test("an issue on a field the form does not render is a toast", () => {
    expect(
      apiFieldErrors({
        status: 422,
        value: {
          code: "validation_failed",
          message: "bad",
          issues: [{ field: "password", message: "x" }],
        },
      })
    ).toEqual({ fieldErrors: {}, formError: { message: "bad" } });
  });

  test("403, 5xx and a thrown network error are a toast", () => {
    expect(apiFieldErrors(refusal(403, "forbidden", "no")).formError).toEqual({
      message: "no",
    });
    expect(apiFieldErrors(refusal(500, "internal_error")).fieldErrors).toEqual(
      {}
    );
    expect(apiFieldErrors(new TypeError("Failed to fetch"))).toEqual({
      fieldErrors: {},
      formError: { message: null },
    });
  });

  test("an unknown 409 is a toast", () => {
    expect(apiFieldErrors(refusal(409, "something_else", "x"))).toEqual({
      fieldErrors: {},
      formError: { message: "x" },
    });
  });
});

describe("toggleRole", () => {
  test("the first role ticked becomes the default", () => {
    expect(toggleRole(EMPTY_ACCOUNT_FORM, "r1", true)).toMatchObject({
      roleIds: ["r1"],
      roleId: "r1",
    });
  });

  test("a second role is added in tick order, the default stays", () => {
    const next = toggleRole(valid, "r2", true);
    expect(next.roleIds).toEqual(["r1", "r2"]);
    expect(next.roleId).toBe("r1");
  });

  test("unticking the default moves it to the first role still held", () => {
    const two = { ...valid, roleIds: ["r1", "r2", "r3"], roleId: "r1" };
    expect(toggleRole(two, "r1", false)).toMatchObject({
      roleIds: ["r2", "r3"],
      roleId: "r2",
    });
  });

  test("unticking a role that is not the default keeps the default", () => {
    const two = { ...valid, roleIds: ["r1", "r2"], roleId: "r1" };
    expect(toggleRole(two, "r2", false).roleId).toBe("r1");
  });

  test("unticking the last role leaves no default", () => {
    expect(toggleRole(valid, "r1", false)).toMatchObject({
      roleIds: [],
      roleId: "",
    });
  });
});

describe("accountFormValues", () => {
  test("holds the account's own values, the default among its roles", () => {
    expect(
      accountFormValues({
        name: "Sari",
        email: null,
        nik: "503220421",
        roleId: "r2",
        roles: [
          { id: "r2", name: "B", scope: "all" },
          { id: "r1", name: "A", scope: "all" },
        ],
        active: false,
      })
    ).toEqual({
      name: "Sari",
      email: "",
      nik: "503220421",
      roleIds: ["r2", "r1"],
      roleId: "r2",
      active: false,
    });
  });
});

describe("returning to the list", () => {
  test("accepts the list path with its query and falls back otherwise", () => {
    expect(safeReturnTo("/users?q=a&page=2")).toBe("/users?q=a&page=2");
    expect(safeReturnTo("/users/import")).toBe("/users");
    expect(safeReturnTo("//evil.example/users")).toBe("/users");
    expect(safeReturnTo(undefined)).toBe("/users");
  });

  test("the add and edit links carry the list view", () => {
    expect(addAccountHref("/users?status=in.inactive")).toBe(
      "/users/new?returnTo=%2Fusers%3Fstatus%3Din.inactive"
    );
    expect(editAccountHref("abc", "/users?page=2")).toBe(
      "/users/abc/edit?returnTo=%2Fusers%3Fpage%3D2"
    );
  });
});
