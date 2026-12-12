import { describe, expect, test } from "bun:test";

import { accountFilterFields } from "@/lib/accounts-filters";
import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

describe("the account list's filter menu", () => {
  const fields = accountFilterFields(id);

  test("offers the spec's fields: Status, in the columns section", () => {
    expect(
      menuSections(fields, {}).map((s) => s.fields.map((f) => f.key))
    ).toEqual([["status"]]);
  });

  test("Status is any of / none of, with Aktif and Nonaktif", () => {
    const status = fields.find((f) => f.key === "status")!;
    expect(status.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(status.options).toEqual([
      { value: "active", label: id.stAktif },
      { value: "inactive", label: id.stNonaktif },
    ]);
  });
});
