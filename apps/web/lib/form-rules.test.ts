import { describe, expect, test } from "bun:test";

import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  safeReturnPath,
} from "@/lib/form-rules";

/** A second, non-employee form: a catalogue entry with a name and a parent. */
const declaration = {
  order: ["name", "parentId"] as const,
  apiFields: { name: "name", companyId: "parentId" },
  conflicts: { entry_exists: "name" },
};

const issues = (...list: { field: string; message: string }[]) => ({
  status: 422,
  value: { code: "validation_failed", message: "bad", issues: list },
});

describe("apiFieldErrorsFor", () => {
  test("the field list is read from `errors` as it is from `issues`", () => {
    const envelope = (...errors: { field: string; message: string }[]) => ({
      status: 422,
      value: {
        status: 422,
        success: false,
        code: "validation_failed",
        message: "bad",
        errors,
      },
    });
    expect(
      apiFieldErrorsFor(
        declaration,
        envelope(
          { field: "companyId", message: "x" },
          { field: "code", message: "b" }
        )
      )
    ).toEqual({
      fieldErrors: { parentId: { message: "x" } },
      formError: { message: "bad" },
    });
  });

  test("a 422 issue on a rendered field lands on that field", () => {
    expect(
      apiFieldErrorsFor(
        declaration,
        issues({ field: "name", message: "too long" })
      )
    ).toEqual({
      fieldErrors: { name: { message: "too long" } },
      formError: null,
    });
  });

  test("an API field name maps to the form's own field", () => {
    expect(
      apiFieldErrorsFor(
        declaration,
        issues({ field: "companyId", message: "x" })
      ).fieldErrors
    ).toEqual({ parentId: { message: "x" } });
  });

  test("an issue on an unrendered field is a toast, the rest is kept", () => {
    expect(
      apiFieldErrorsFor(
        declaration,
        issues({ field: "name", message: "a" }, { field: "code", message: "b" })
      )
    ).toEqual({
      fieldErrors: { name: { message: "a" } },
      formError: { message: "bad" },
    });
  });

  test("a 409 with a mapped code lands on the named field", () => {
    expect(
      apiFieldErrorsFor(declaration, {
        status: 409,
        value: { code: "entry_exists", message: "dup" },
      })
    ).toEqual({ fieldErrors: { name: "taken" }, formError: null });
  });

  test("a 409 with no mapped field becomes a toast", () => {
    expect(
      apiFieldErrorsFor(declaration, {
        status: 409,
        value: { code: "other_conflict", message: "nope" },
      })
    ).toEqual({ fieldErrors: {}, formError: { message: "nope" } });
  });

  test("a 422 with a code the form names lands on that field, with the API's words", () => {
    const withRefusals = {
      ...declaration,
      refusals: { bad_name: "name" as const },
    };
    expect(
      apiFieldErrorsFor(withRefusals, {
        status: 422,
        value: { code: "bad_name", message: "Nama wajib diisi" },
      })
    ).toEqual({
      fieldErrors: { name: { message: "Nama wajib diisi" } },
      formError: null,
    });
  });

  test("a 422 with an unnamed code, or a form without refusals, is a toast", () => {
    const body = { status: 422, value: { code: "bad_name", message: "x" } };
    expect(apiFieldErrorsFor(declaration, body)).toEqual({
      fieldErrors: {},
      formError: { message: "x" },
    });
    expect(
      apiFieldErrorsFor(
        { ...declaration, refusals: { other: "name" as const } },
        body
      ).formError
    ).toEqual({ message: "x" });
  });

  test("403, 5xx and a network failure become a toast", () => {
    expect(
      apiFieldErrorsFor(declaration, {
        status: 403,
        value: { code: "forbidden", message: "no" },
      }).formError
    ).toEqual({ message: "no" });
    expect(
      apiFieldErrorsFor(declaration, { status: 500, value: "boom" })
    ).toEqual({
      fieldErrors: {},
      formError: { message: null },
    });
    expect(
      apiFieldErrorsFor(declaration, new TypeError("Failed to fetch"))
    ).toEqual({ fieldErrors: {}, formError: { message: null } });
  });
});

describe("firstInvalidFieldIn", () => {
  test("follows the declared order, not the error order", () => {
    expect(
      firstInvalidFieldIn(declaration.order, {
        parentId: "required",
        name: "required",
      })
    ).toBe("name");
  });

  test("skips fields that cannot take focus", () => {
    expect(
      firstInvalidFieldIn(
        declaration.order,
        { name: "required", parentId: "required" },
        (k) => k !== "name"
      )
    ).toBe("parentId");
  });

  test("no errors, no field", () => {
    expect(firstInvalidFieldIn(declaration.order, {})).toBeNull();
  });
});

describe.each(["/departments", "/positions"])("safeReturnPath %s", (path) => {
  test("accepts the list path with or without a query string", () => {
    expect(safeReturnPath(path, path)).toBe(path);
    expect(safeReturnPath(path, `${path}?q=a&page=2`)).toBe(
      `${path}?q=a&page=2`
    );
  });

  test("drops a fragment and an empty query", () => {
    expect(safeReturnPath(path, `${path}?#x`)).toBe(path);
    expect(safeReturnPath(path, `${path}?q=a#x`)).toBe(`${path}?q=a`);
  });

  test.each([
    "https://evil.example/x",
    "//evil.example/x",
    `${path}\\..\\x`,
    `${path}\n?q=1`,
    `${path}/../admin`,
    `${path}/./`,
    `${path}x`,
    `${path}/child`,
    "/employees",
    "",
  ])("falls back for %j", (raw) => {
    expect(safeReturnPath(path, raw)).toBe(path);
  });

  test("falls back for a non-string", () => {
    expect(safeReturnPath(path, undefined)).toBe(path);
    expect(safeReturnPath(path, ["a", "b"])).toBe(path);
  });
});

describe("safeReturnPath with encoded or split input", () => {
  test.each([
    "/use%0Ars",
    "/users%2F..%2F..",
    "/users%2f..%2f..",
    "/%75sers%0A?q=1",
    "/\tusers",
    "/users\t?q=1",
    "/us ers",
    " /users",
    "/users ",
    "/ users",
    "//evil.com",
    "//evil.com/users",
    "/users-evil",
    "/users%2Fchild",
    "/users/%2e%2e/admin",
  ])("falls back to the bare list for %j", (raw) => {
    expect(safeReturnPath("/users", raw)).toBe("/users");
  });
});
