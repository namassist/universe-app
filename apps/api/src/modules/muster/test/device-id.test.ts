import { describe, expect, test } from "bun:test";

import { nextDeviceId } from "../device-id";

describe("the next wall ID a kind suggests", () => {
  test("starts at 01 when the kind has no wall yet", () => {
    expect(nextDeviceId("DSP-F", [])).toBe("DSP-F01");
    expect(nextDeviceId("DSP-F", ["DSP-A01", "SOMETHING"])).toBe("DSP-F01");
  });

  test("is the highest number in use plus one", () => {
    expect(nextDeviceId("DSP-F", ["DSP-F01", "DSP-F02", "DSP-F03"])).toBe(
      "DSP-F04"
    );
  });

  test("does not fill gaps: the highest wins, not the first free", () => {
    expect(nextDeviceId("DSP-F", ["DSP-F01", "DSP-F07", "DSP-F03"])).toBe(
      "DSP-F08"
    );
  });

  test("keeps two digits at least and grows past them", () => {
    expect(nextDeviceId("DSP-A", ["DSP-A08"])).toBe("DSP-A09");
    expect(nextDeviceId("DSP-A", ["DSP-A09"])).toBe("DSP-A10");
    expect(nextDeviceId("DSP-A", ["DSP-A99"])).toBe("DSP-A100");
  });

  test("ignores ids that are the prefix and something other than digits", () => {
    expect(
      nextDeviceId("DSP-F", [
        "DSP-FX",
        "DSP-F2B",
        "DSP-F-5",
        "DSP-F",
        "DSP-F03",
      ])
    ).toBe("DSP-F04");
  });

  test("reads the prefix as written, so another kind's ids do not count", () => {
    expect(nextDeviceId("DSP-A", ["DSP-F50", "DSP-A02"])).toBe("DSP-A03");
  });

  test("a number too large to count exactly is ignored, not trusted", () => {
    expect(
      nextDeviceId("DSP-F", ["DSP-F99999999999999999999", "DSP-F02"])
    ).toBe("DSP-F03");
  });
});
