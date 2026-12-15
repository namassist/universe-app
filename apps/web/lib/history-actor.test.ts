import { describe, expect, test } from "bun:test";

import { withActor } from "@/lib/history-actor";
import { id } from "@/lib/i18n/id";

describe("a history entry names who made it", () => {
  test("after what the entry already says", () => {
    expect(withActor(id, "hidrolik bocor", "Budi Santoso")).toBe(
      "hidrolik bocor · oleh Budi Santoso"
    );
  });

  /* Entries older than #204 have no actor: who made them is not known, and a
     placeholder would claim otherwise. */
  test("an entry with no actor says only what it said", () => {
    expect(withActor(id, "Import fleet", null)).toBe("Import fleet");
  });
});
