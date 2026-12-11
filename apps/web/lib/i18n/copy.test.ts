import { describe, expect, test } from "bun:test";

import { en } from "./en";
import { id } from "./id";

/* docs/rules.md #15: dictionary copy uses `·`, `:` or punctuation, never an
   em dash. The one kept is the printer test slip's own printed words. */
const SLIP = "TES PRINTER — BUKAN TIKET";

describe.each([
  ["id", id],
  ["en", en],
] as const)("%s dictionary", (_, dict) => {
  test("has no em dash outside the printer slip's quoted text", () => {
    const offenders = Object.entries(dict)
      .filter(([, text]) => text.replaceAll(SLIP, "").includes("—"))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });
});
