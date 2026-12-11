/**
 * How long a catalogue read may be reused. The selection lists (active only)
 * are slow-moving and read by several screens, so they are kept for ten
 * minutes; the management screens' all-rows read stays on the global default so
 * an admin editing a catalogue sees it as it is.
 */

import { describe, expect, test } from "bun:test";

import { masterQueryOptions } from "./master";

describe("masterQueryOptions staleTime", () => {
  test("the active-only selection list is fresh for ten minutes", () => {
    expect(masterQueryOptions("jabatan", true).staleTime).toBe(600_000);
  });

  test("the all-rows variant keeps the global default", () => {
    expect(masterQueryOptions("jabatan").staleTime).toBeUndefined();
    expect(masterQueryOptions("jabatan", false).staleTime).toBeUndefined();
  });
});
