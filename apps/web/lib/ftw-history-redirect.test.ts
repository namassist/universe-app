import { describe, expect, test } from "bun:test";

import { ftwHistoryTarget } from "./ftw-history-redirect";

describe("the old history links", () => {
  test("an operator's link lands on that operator's last 30 days, both halves", () => {
    expect(ftwHistoryTarget({ nik: "12345" })).toBe(
      "/fit-to-work?q=12345&date=last.30&shift=all"
    );
    expect(ftwHistoryTarget(new URLSearchParams("nik=12345"))).toBe(
      "/fit-to-work?q=12345&date=last.30&shift=all"
    );
  });

  test("the bare page lands on everyone's last 30 days", () => {
    expect(ftwHistoryTarget({})).toBe("/fit-to-work?date=last.30&shift=all");
    expect(ftwHistoryTarget({ nik: "  " })).toBe(
      "/fit-to-work?date=last.30&shift=all"
    );
  });
});
