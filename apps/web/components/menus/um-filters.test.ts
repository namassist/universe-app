import { describe, expect, test } from "bun:test";

import { id as t } from "@/lib/i18n/id";
import {
  filterRows,
  type Filter,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";

import { roleAccess, roleFields, userAccess, userFields } from "./um-filters";

const pick = <Row extends { id: string }>(
  rows: readonly Row[],
  access: RowAccess<Row>,
  ...filters: Filter[]
) => filterRows(rows, filters, access).map((r) => r.id);

const keys = (fields: readonly FilterField[]) => fields.map((f) => f.key);
const optionsOf = (fields: readonly FilterField[], key: string) => {
  const field = fields.find((f) => f.key === key);
  return field?.type === "multi"
    ? field.options.map((o) => [o.value, o.label])
    : [];
};

const search = (value: string, op: "contains" | "ncontains" = "contains") =>
  ({ key: "q", op, value }) as Filter;
const any = (key: string, ...value: string[]) =>
  ({ key, op: "any", value }) as Filter;
const none = (key: string, ...value: string[]) =>
  ({ key, op: "none", value }) as Filter;

describe("users", () => {
  const roles = [
    { id: "r-admin", name: "Admin" },
    { id: "r-disp", name: "Dispatcher" },
    { id: "r-hse", name: "HSE" },
  ];
  const rows = [
    {
      id: "u1",
      email: "agus@site.id",
      nik: "503220421",
      name: "Agus Salim",
      active: true,
      mustChangePassword: false,
      roles: [{ id: "r-admin" }],
    },
    {
      id: "u2",
      email: null,
      nik: "503220999",
      name: "Budi",
      active: false,
      mustChangePassword: true,
      /* Dispatcher by default, HSE as an extra. */
      roles: [{ id: "r-disp" }, { id: "r-hse" }],
    },
    {
      id: "u3",
      email: "citra@site.id",
      nik: null,
      name: "Citra",
      active: true,
      mustChangePassword: true,
      roles: [{ id: "r-disp" }],
    },
  ];

  test("offers the search, role, password and status", () => {
    const fields = userFields(t, roles);
    expect(keys(fields)).toEqual(["q", "role", "password", "status"]);
    expect(optionsOf(fields, "role")).toEqual([
      ["r-admin", "Admin"],
      ["r-disp", "Dispatcher"],
      ["r-hse", "HSE"],
    ]);
    expect(optionsOf(fields, "password").map(([v]) => v)).toEqual([
      "must",
      "set",
    ]);
    expect(optionsOf(fields, "status").map(([v]) => v)).toEqual(["on", "off"]);
  });

  test("the search looks in the email, the name and the NIK", () => {
    expect(pick(rows, userAccess, search("agus@"))).toEqual(["u1"]);
    expect(pick(rows, userAccess, search("budi"))).toEqual(["u2"]);
    expect(pick(rows, userAccess, search("0999"))).toEqual(["u2"]);
    expect(pick(rows, userAccess, search("site.id", "ncontains"))).toEqual([
      "u2",
    ]);
  });

  test("the search does not look in the role, which has a field", () => {
    expect(pick(rows, userAccess, search("dispatcher"))).toEqual([]);
  });

  test("a role matches every role a user holds, not only the default", () => {
    expect(pick(rows, userAccess, any("role", "r-hse"))).toEqual(["u2"]);
    expect(pick(rows, userAccess, any("role", "r-disp"))).toEqual(["u2", "u3"]);
    expect(pick(rows, userAccess, none("role", "r-hse"))).toEqual(["u1", "u3"]);
  });

  test("password tells who still has to change theirs", () => {
    expect(pick(rows, userAccess, any("password", "must"))).toEqual([
      "u2",
      "u3",
    ]);
    expect(pick(rows, userAccess, any("password", "set"))).toEqual(["u1"]);
  });

  test("status reads active and inactive", () => {
    expect(pick(rows, userAccess, any("status", "off"))).toEqual(["u2"]);
    expect(pick(rows, userAccess, any("status", "on"))).toEqual(["u1", "u3"]);
  });
});

describe("roles", () => {
  const rows = [
    {
      id: "r1",
      name: "Admin",
      description: "Semua menu",
      scope: "all" as const,
    },
    {
      id: "r2",
      name: "Supervisor",
      description: "Departemen sendiri",
      scope: "dept" as const,
    },
    { id: "r3", name: "Operator", description: "", scope: "self" as const },
  ];

  test("offers the search and the scope", () => {
    const fields = roleFields(t);
    expect(keys(fields)).toEqual(["q", "scope"]);
    expect(optionsOf(fields, "scope")).toEqual([
      ["all", t.umScopeAll],
      ["dept", t.umScopeDept],
      ["self", t.umScopeSelf],
    ]);
  });

  test("the search looks in the name and the description", () => {
    expect(pick(rows, roleAccess, search("super"))).toEqual(["r2"]);
    expect(pick(rows, roleAccess, search("semua menu"))).toEqual(["r1"]);
    expect(pick(rows, roleAccess, search("admin", "ncontains"))).toEqual([
      "r2",
      "r3",
    ]);
  });

  test("scope reads the role's reach", () => {
    expect(pick(rows, roleAccess, any("scope", "dept", "self"))).toEqual([
      "r2",
      "r3",
    ]);
    expect(pick(rows, roleAccess, none("scope", "all"))).toEqual(["r2", "r3"]);
  });
});
