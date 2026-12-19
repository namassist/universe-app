/**
 * The import engine's near-match detection. Pure: no store.
 */

import { describe, expect, test } from "bun:test";

import { nearestName, similarity } from "../workbook-import";

describe("near-match detection", () => {
  test("scores by proportion of the longer name, not by absolute distance", () => {
    // One wrong character out of nine is a typo; one out of three is a
    // different word. An absolute threshold cannot tell those apart.
    expect(similarity("bigdiger", "bigdigger")).toBeCloseTo(8 / 9, 5);
    expect(similarity("exc", "exo")).toBeCloseTo(2 / 3, 5);
    expect(similarity("", "")).toBe(1);
  });

  test("flags a misspelling of an existing entry", () => {
    expect(nearestName("excavtor", ["EXCAVATOR", "DUMPTRUCK"])).toBe(
      "EXCAVATOR"
    );
  });

  test("a difference of case alone is a match, not a near match", () => {
    // Nothing should reach this function in that state — it resolves earlier —
    // but reporting "excavator looks like EXCAVATOR" would be nonsense.
    expect(nearestName("excavator", ["EXCAVATOR"])).toBeNull();
  });

  test("an unrelated name is left alone", () => {
    expect(nearestName("BULLDOZER", ["EXCAVATOR", "DUMPTRUCK"])).toBeNull();
  });

  test("returns the closest of several candidates", () => {
    expect(
      nearestName("EXCAVTOR", ["DUMPTRUCK", "EXCAVATION", "EXCAVATOR"])
    ).toBe("EXCAVATOR");
  });

  test("an exact tie keeps the first candidate", () => {
    // `DT R13` is one character from both. Which one gets named does not
    // matter — the message asks "did you mean something that exists", and
    // either answer sends the operator to the same place.
    expect(nearestName("DT R13", ["DT R10", "DT R12"])).toBe("DT R10");
  });

  test("short real codes do trip it — which is why it only ever warns", () => {
    // `DT R10` and `DT R12` are both real and differ by one character. No
    // threshold that catches `excavtor` can spare them, so this is documented
    // as accepted behaviour rather than papered over: it annotates, never
    // blocks, and the operator decides.
    expect(nearestName("DT R14", ["DT R10", "DT R12"])).not.toBeNull();
  });
});
