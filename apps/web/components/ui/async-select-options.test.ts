/**
 * What an AsyncSelect lists, without a browser: the search, when the search
 * box is worth showing, grouped options and the label on the closed control.
 *
 *   cd apps/web && bun test components/ui/async-select-options.test.ts
 */

import { describe, expect, test } from "bun:test";

import {
  controlLabel,
  filterOptions,
  groupRows,
  labelFor,
  localRows,
  placePopover,
  POP_EDGE,
  POP_GAP,
  POP_MAX_H,
  POP_MAX_W,
  POP_MIN_H,
  POP_MIN_W,
  SEARCH_MIN_OPTIONS,
  showsSearch,
  type AsyncOption,
} from "./async-select-options";

const opt = (value: string, label: string, sub?: string): AsyncOption => ({
  value,
  label,
  sub,
});

const fleets = [
  opt("f1", "EX-101", "Disposal Utara"),
  opt("f2", "EX-102", "Pit Selatan"),
  opt("f3", "PC-2000", "Disposal Timur"),
];

describe("filterOptions", () => {
  test("returns every option when the search is blank", () => {
    expect(filterOptions(fleets, "")).toEqual(fleets);
    expect(filterOptions(fleets, "   ")).toEqual(fleets);
  });

  test("matches the label case-insensitively, anywhere in it", () => {
    expect(filterOptions(fleets, "ex-10").map((o) => o.value)).toEqual([
      "f1",
      "f2",
    ]);
    expect(filterOptions(fleets, "2000").map((o) => o.value)).toEqual(["f3"]);
  });

  test("matches the sub as well, so an area finds its fleet", () => {
    expect(filterOptions(fleets, "disposal").map((o) => o.value)).toEqual([
      "f1",
      "f3",
    ]);
  });

  test("trims the search before matching", () => {
    expect(filterOptions(fleets, "  selatan ").map((o) => o.value)).toEqual([
      "f2",
    ]);
  });

  test("returns nothing when nothing matches", () => {
    expect(filterOptions(fleets, "zzz")).toEqual([]);
  });
});

describe("showsSearch", () => {
  test("hides the search on a short list", () => {
    expect(showsSearch({ count: 3 })).toBe(false);
    expect(showsSearch({ count: SEARCH_MIN_OPTIONS })).toBe(false);
  });

  test("shows the search once the list is longer than the threshold", () => {
    expect(showsSearch({ count: SEARCH_MIN_OPTIONS + 1 })).toBe(true);
  });

  test("always shows it when the options come from the server", () => {
    expect(showsSearch({ count: 0, remote: true })).toBe(true);
  });

  test("an explicit choice wins over the count", () => {
    expect(showsSearch({ count: 2, searchable: true })).toBe(true);
    expect(showsSearch({ count: 50, searchable: false })).toBe(false);
    expect(showsSearch({ count: 0, remote: true, searchable: false })).toBe(
      false
    );
  });
});

describe("groupRows", () => {
  const groups = [
    { label: "Bus Malam", options: [opt("B01", "B01"), opt("B02", "B02")] },
    { label: "Bus Pagi", options: [opt("P01", "P01")] },
  ];

  test("puts a heading above each group's options", () => {
    expect(groupRows(groups, "")).toEqual([
      { kind: "heading", label: "Bus Malam" },
      { kind: "option", option: opt("B01", "B01") },
      { kind: "option", option: opt("B02", "B02") },
      { kind: "heading", label: "Bus Pagi" },
      { kind: "option", option: opt("P01", "P01") },
    ]);
  });

  test("keeps only matching options, and drops a group left empty", () => {
    expect(groupRows(groups, "b02")).toEqual([
      { kind: "heading", label: "Bus Malam" },
      { kind: "option", option: opt("B02", "B02") },
    ]);
  });

  test("a search that names the group keeps the whole group", () => {
    expect(groupRows(groups, "pagi")).toEqual([
      { kind: "heading", label: "Bus Pagi" },
      { kind: "option", option: opt("P01", "P01") },
    ]);
  });

  test("leaves out a group that has no options at all", () => {
    expect(groupRows([{ label: "Kosong", options: [] }], "")).toEqual([]);
  });
});

describe("labelFor", () => {
  const shifts = [
    opt("", "Semua shift"),
    opt("day", "Siang"),
    opt("night", "Malam"),
  ];

  test("finds the label of the chosen value", () => {
    expect(labelFor(shifts, "night")).toBe("Malam");
  });

  test("finds the label of an empty value, so 'all' reads as 'all'", () => {
    expect(labelFor(shifts, "")).toBe("Semua shift");
  });

  test("is undefined for a value that is not on the list", () => {
    expect(labelFor(shifts, "gone")).toBeUndefined();
    expect(labelFor(fleets, "")).toBeUndefined();
  });
});

describe("placePopover", () => {
  const vw = 1280;
  const vh = 800;
  const anchor = (top: number, left: number, width = 300, height = 40) => ({
    top,
    bottom: top + height,
    left,
    right: left + width,
    width,
  });

  test("opens below the control, at least as wide as it", () => {
    expect(placePopover(anchor(100, 40), vw, vh)).toEqual({
      left: 40,
      minWidth: 300,
      maxWidth: POP_MAX_W,
      top: 140 + POP_GAP,
      maxHeight: POP_MAX_H,
    });
  });

  test("is never narrower than the minimum", () => {
    expect(placePopover(anchor(100, 40, 120), vw, vh).minWidth).toBe(POP_MIN_W);
  });

  test("may grow past a narrow control to fit long labels", () => {
    const place = placePopover(anchor(100, 353, 220), 1440, vh);
    expect(place.minWidth).toBe(220);
    expect(place.maxWidth).toBe(POP_MAX_W);
    expect(place.left).toBe(353);
  });

  test("a control wider than the cap keeps its own width", () => {
    const place = placePopover(anchor(100, 40, 506), vw, vh);
    expect(place.minWidth).toBe(506);
    expect(place.maxWidth).toBe(506);
  });

  test("near the right edge it hangs from the control's right side", () => {
    // the leaderboard's department filter: 220px at the far right
    const place = placePopover(anchor(120, 1196, 220), 1440, vh);
    expect(place.left).toBeUndefined();
    expect(place.right).toBe(1440 - 1416);
    expect(place.maxWidth).toBe(POP_MAX_W);
  });

  test("a control past the right edge is pulled back inside", () => {
    const place = placePopover(anchor(100, 1200), vw, vh);
    expect(place.right).toBe(POP_EDGE);
  });

  test("is never pushed past the left edge", () => {
    expect(placePopover(anchor(100, -50), vw, vh).left).toBe(POP_EDGE);
  });

  test("is never wider than the viewport", () => {
    const place = placePopover(anchor(100, 0, 500), 360, vh);
    expect(place.minWidth).toBe(360 - 2 * POP_EDGE);
    expect(place.maxWidth).toBe(360 - 2 * POP_EDGE);
  });

  test("opens upward when there is no room below and more above", () => {
    const top = vh - 40 - (POP_MAX_H - 10);
    const place = placePopover(anchor(top, 40), vw, vh);
    expect(place.bottom).toBe(vh - top + POP_GAP);
    expect(place.top).toBeUndefined();
    expect(place.maxHeight).toBe(POP_MAX_H);
  });

  test("stays below when the room above is smaller still", () => {
    const place = placePopover(anchor(200, 40), vw, 500);
    expect(place.top).toBe(240 + POP_GAP);
    expect(place.bottom).toBeUndefined();
  });

  test("shrinks to the room it has when neither side fits it", () => {
    // 240px tall viewport, control in the middle: ~100px each side
    const place = placePopover(anchor(100, 40), vw, 240);
    expect(place.maxHeight).toBe(240 - 140 - POP_GAP - POP_EDGE);
  });

  test("never shrinks below a usable height", () => {
    const place = placePopover(anchor(10, 40), vw, 60);
    expect(place.maxHeight).toBe(POP_MIN_H);
  });
});

describe("controlLabel", () => {
  const shifts = [opt("", "Semua shift"), opt("day", "Siang")];

  test("an explicit valueLabel wins", () => {
    expect(controlLabel(shifts, "day", "Siang (custom)")).toBe(
      "Siang (custom)"
    );
  });

  test("an empty valueLabel counts as none, so the placeholder can show", () => {
    expect(controlLabel([], "", "")).toBeUndefined();
  });

  test("falls back to the label of the chosen option, empty value included", () => {
    expect(controlLabel(shifts, "", undefined)).toBe("Semua shift");
    expect(controlLabel(shifts, "", "")).toBe("Semua shift");
  });

  test("is undefined when nothing names the value", () => {
    expect(controlLabel(shifts, "gone", undefined)).toBeUndefined();
  });
});

describe("localRows", () => {
  const none = opt("", "Tanpa transport");
  const groups = [
    { label: "Bus Malam", options: [opt("B01", "B01")] },
    { label: "Bus Pagi", options: [opt("P01", "P01")] },
  ];

  test("loose options come first, then each group under its heading", () => {
    expect(localRows([none], groups, "")).toEqual([
      { kind: "option", option: none },
      { kind: "heading", label: "Bus Malam" },
      { kind: "option", option: opt("B01", "B01") },
      { kind: "heading", label: "Bus Pagi" },
      { kind: "option", option: opt("P01", "P01") },
    ]);
  });

  test("the search narrows both parts", () => {
    expect(localRows([none], groups, "p01")).toEqual([
      { kind: "heading", label: "Bus Pagi" },
      { kind: "option", option: opt("P01", "P01") },
    ]);
    expect(localRows([none], groups, "tanpa")).toEqual([
      { kind: "option", option: none },
    ]);
  });

  test("works with either part missing", () => {
    expect(localRows(undefined, undefined, "")).toEqual([]);
    expect(localRows([none], undefined, "")).toEqual([
      { kind: "option", option: none },
    ]);
  });
});
