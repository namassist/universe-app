import { describe, expect, test } from "bun:test";

import {
  addressOf,
  BACK,
  backEndedInPlace,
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

describe("addressOf", () => {
  test("is the path with its query, as the router reports them", () => {
    expect(addressOf("/employees", "?page=2&q=ali")).toBe(
      "/employees?page=2&q=ali"
    );
  });

  test("a path with no query is the bare path", () => {
    expect(addressOf("/employees", "")).toBe("/employees");
    expect(addressOf("/employees", "?")).toBe("/employees");
  });

  test("reads the browser's search string the way useSearchParams prints it", () => {
    // location.search keeps the raw spelling, useSearchParams().toString()
    // re-encodes it; both must land on the same address
    expect(addressOf("/employees", "?q=a%20b")).toBe(
      addressOf("/employees", "?q=a+b")
    );
  });
});

describe("backEndedInPlace", () => {
  // The previous history entry can hold the very same path and query (a
  // filter written in place and then reverted, or a page opened twice). The
  // address never changes, so waiting for it to change would spin forever.
  test("a back that lands on the address it left changes nothing to wait for", () => {
    expect(backEndedInPlace("/employees?page=2", "/employees?page=2")).toBe(
      true
    );
  });

  test("a back that lands elsewhere is still on its way", () => {
    expect(backEndedInPlace("/employees/new", "/employees")).toBe(false);
  });
});
