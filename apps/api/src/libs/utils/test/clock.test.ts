import { describe, expect, test } from "bun:test";

import { stageMinutes } from "@utils";

describe("stage time arithmetic", () => {
  test("reads a Postgres time as minutes since midnight", () => {
    expect(stageMinutes("00:00:00")).toBe(0);
    expect(stageMinutes("05:20:00")).toBe(320);
    expect(stageMinutes("23:59:00")).toBe(1439);
  });
});
