import { describe, expect, test } from "bun:test";

import { ACCOUNT_FILTER_SPEC } from "@universe/contracts";

import { accountFilterFields } from "@/lib/accounts-filters";
import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

const roles = [
  { value: "r1", label: "Admin" },
  { value: "r2", label: "Operator" },
];

describe("the account list's filter menu", () => {
  const fields = accountFilterFields(id, { roles });
  const field = (key: string) => fields.find((f) => f.key === key)!;

  test("declares exactly the spec's fields, in its order", () => {
    expect(fields.map((f) => f.key)).toEqual(Object.keys(ACCOUNT_FILTER_SPEC));
  });

  test("Role, Status and Password are columns; Role default is under Lainnya", () => {
    expect(
      menuSections(fields, {}).map((s) => [
        s.section,
        s.fields.map((f) => f.key),
      ])
    ).toEqual([
      ["column", ["role", "status", "password"]],
      ["other", ["defaultRole"]],
    ]);
  });

  test("Role is a set: has any of, has all of, has none of, never empty", () => {
    const role = field("role");
    expect(role.type).toBe("set");
    expect(role.operators.map((o) => o.value)).toEqual(["any", "all", "none"]);
    expect(role.operators.map((o) => o.label)).toEqual([
      id.fltOpAny,
      id.fltOpAll,
      id.fltOpNone,
    ]);
    expect(role.options).toEqual(roles);
  });

  test("Status is any of / none of, with Aktif and Nonaktif", () => {
    const status = field("status");
    expect(status.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(status.options).toEqual([
      { value: "active", label: id.stAktif },
      { value: "inactive", label: id.stNonaktif },
    ]);
  });

  test("Password is any of / none of, Harus ganti and Sudah diganti", () => {
    const password = field("password");
    expect(password.label).toBe(id.fltPassword);
    expect(password.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(password.options).toEqual([
      { value: "mustChange", label: id.fltPwMustChange },
      { value: "changed", label: id.fltPwChanged },
    ]);
  });

  test("Role default is any of / none of over the same roles, never empty", () => {
    const def = field("defaultRole");
    expect(def.section).toBe("other");
    expect(def.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(def.options).toEqual(roles);
  });

  test("the role choices are empty until the selection list loads", () => {
    const bare = accountFilterFields(id);
    expect(bare.find((f) => f.key === "role")!.options).toEqual([]);
    expect(bare.find((f) => f.key === "defaultRole")!.options).toEqual([]);
  });
});
