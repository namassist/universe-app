/**
 * A page's tab to and from the URL — the URL being a string anybody can type.
 *
 *   cd apps/web && bun test lib/url-tab.test.ts
 */

import { describe, expect, test } from "bun:test";

import { readTab, withTab } from "./url-tab";

const TABS = ["taps", "devices", "live"] as const;

describe("readTab", () => {
  test("reads a tab the page has", () => {
    const params = new URLSearchParams("view=devices&date=2026-12-01");
    expect(readTab(params, "view", TABS, "taps")).toBe("devices");
  });

  test("falls back when the URL names no tab", () => {
    const params = new URLSearchParams("date=2026-12-01");
    expect(readTab(params, "view", TABS, "taps")).toBe("taps");
  });

  test("falls back on a tab the page does not have", () => {
    expect(
      readTab(new URLSearchParams("view=admin"), "view", TABS, "taps")
    ).toBe("taps");
    expect(readTab(new URLSearchParams("view="), "view", TABS, "taps")).toBe(
      "taps"
    );
  });

  test("is case-sensitive, as the values it writes are", () => {
    const params = new URLSearchParams("view=Live");
    expect(readTab(params, "view", TABS, "taps")).toBe("taps");
  });
});

describe("withTab", () => {
  test("writes a tab that is not the default", () => {
    const next = withTab(new URLSearchParams(), "view", "live", "taps");
    expect(next.toString()).toBe("view=live");
  });

  test("leaves the default out, so the plain link stays plain", () => {
    const next = withTab(
      new URLSearchParams("view=devices"),
      "view",
      "taps",
      "taps"
    );
    expect(next.toString()).toBe("");
  });

  test("keeps the other parameters, filters included, in their place", () => {
    const current = new URLSearchParams(
      "date=2026-12-01&view=devices&machine.in=10.0.0.1&machine.in=10.0.0.2"
    );
    const next = withTab(current, "view", "live", "taps");
    expect(next.getAll("machine.in")).toEqual(["10.0.0.1", "10.0.0.2"]);
    expect(next.get("date")).toBe("2026-12-01");
    expect(next.getAll("view")).toEqual(["live"]);
  });

  test("collapses a repeated tab parameter into one", () => {
    const current = new URLSearchParams("view=live&view=devices");
    const next = withTab(current, "view", "devices", "taps");
    expect(next.getAll("view")).toEqual(["devices"]);
  });

  test("does not modify its input", () => {
    const current = new URLSearchParams("view=devices");
    withTab(current, "view", "live", "taps");
    expect(current.toString()).toBe("view=devices");
  });
});
