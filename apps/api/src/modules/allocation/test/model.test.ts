/**
 * Why somebody is not in the running for a unit, worded once for the
 * operator's Home and a scanned card.
 *
 *   bun test src/modules/allocation/test/model.test.ts
 */

import { describe, expect, test } from "bun:test";

import { notAllocatedReason } from "../model";

describe("why somebody is not allocated", () => {
  test("an active employee in an allocated position is allocatable", () => {
    expect(
      notAllocatedReason({ status: "aktif", fleetAllocation: true })
    ).toBeNull();
  });

  /* An Operator DT on standby: the position is allocated, the person is not
     (2026-12-01, the app said "your position" to every one of them). */
  test("standby is the employee's status, not the position", () => {
    expect(
      notAllocatedReason({ status: "standby", fleetAllocation: true })
    ).toBe("employee-not-active");
  });

  test("nonaktif is the employee's status too", () => {
    expect(
      notAllocatedReason({ status: "nonaktif", fleetAllocation: true })
    ).toBe("employee-not-active");
  });

  test("an active employee in a position allocation is not about", () => {
    expect(
      notAllocatedReason({ status: "aktif", fleetAllocation: false })
    ).toBe("position-not-allocated");
  });

  /* Both fail: the status is what their admin acts on first. */
  test("when both fail, the status is named", () => {
    expect(
      notAllocatedReason({ status: "standby", fleetAllocation: false })
    ).toBe("employee-not-active");
  });

  /* A left join that found no position reads null, not "allocated". */
  test("an unknown position is not an allocated one", () => {
    expect(notAllocatedReason({ status: "aktif", fleetAllocation: null })).toBe(
      "position-not-allocated"
    );
  });
});
