/**
 * The pure rules of the photo review dialog: what counts as a reason for
 * refusing.
 *
 *   bun test components/menus/photo-review-rules.test.ts
 */

import { describe, expect, test } from "bun:test";

import { cleanReason, nextAfter } from "./photo-review-rules";

describe("cleanReason", () => {
  test("trims the reason", () => {
    expect(cleanReason("  Belum memakai seragam  ")).toBe(
      "Belum memakai seragam"
    );
  });

  test("is null when nothing is left, so the dialog keeps the button off", () => {
    expect(cleanReason("   ")).toBeNull();
    expect(cleanReason("")).toBeNull();
  });
});

describe("nextAfter", () => {
  const queue = [{ nik: "A" }, { nik: "B" }, { nik: "C" }];

  test("moves to the person after the one just decided", () => {
    expect(nextAfter(queue, "A")).toBe("B");
  });

  test("falls back to the one before when the last was decided", () => {
    expect(nextAfter(queue, "C")).toBe("B");
  });

  test("is null when nobody else is waiting", () => {
    expect(nextAfter([{ nik: "A" }], "A")).toBeNull();
    expect(nextAfter([], "A")).toBeNull();
  });
});
