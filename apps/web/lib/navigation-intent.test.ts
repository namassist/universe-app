import { describe, expect, test } from "bun:test";

import {
  BACK,
  isTargetPending,
  pendingTarget,
  requestNavigation,
} from "./navigation-intent";

describe("requestNavigation", () => {
  test("a first click is accepted and becomes the one in flight", () => {
    expect(requestNavigation(null, "/employees/photos")).toEqual({
      accepted: true,
      inFlight: "/employees/photos",
    });
  });

  test("a second click on the one in flight is ignored", () => {
    expect(requestNavigation("/employees/photos", "/employees/photos")).toEqual(
      { accepted: false, inFlight: "/employees/photos" }
    );
  });

  test("a click on a different target is accepted and the last click wins", () => {
    expect(requestNavigation("/employees/photos", "/employees/import")).toEqual(
      { accepted: true, inFlight: "/employees/import" }
    );
  });

  test("going back twice is one navigation", () => {
    expect(requestNavigation(BACK, BACK).accepted).toBe(false);
    expect(requestNavigation("/employees", BACK).accepted).toBe(true);
  });
});

describe("pendingTarget", () => {
  test("nothing is pending once the page has changed", () => {
    expect(pendingTarget(false, "/employees/import")).toBeNull();
  });

  test("the target in flight is pending while the transition runs", () => {
    expect(pendingTarget(true, "/employees/import")).toBe("/employees/import");
  });

  test("a transition with no known target pends nothing in particular", () => {
    expect(pendingTarget(true, null)).toBeNull();
  });

  // Back changes the address at once and keeps the old page on screen until
  // the previous one has loaded, and no transition covers that wait.
  test("a back stays pending while the address is still the one it left", () => {
    expect(
      pendingTarget(false, BACK, {
        from: "/employees/new",
        now: "/employees/new",
      })
    ).toBe(BACK);
  });

  test("a back is over once the address has changed", () => {
    expect(
      pendingTarget(false, BACK, { from: "/employees/new", now: "/employees" })
    ).toBeNull();
  });

  test("only a back is held by the address, a push is held by its transition", () => {
    expect(
      pendingTarget(false, "/employees/import", {
        from: "/employees",
        now: "/employees",
      })
    ).toBeNull();
  });
});

describe("isTargetPending", () => {
  test("only the button leading to the pending target is busy", () => {
    expect(isTargetPending("/employees/NIK1", "/employees/NIK1")).toBe(true);
    expect(isTargetPending("/employees/NIK1", "/employees/NIK2")).toBe(false);
    expect(isTargetPending(null, "/employees/NIK1")).toBe(false);
  });
});
