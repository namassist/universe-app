import { describe, expect, test } from "bun:test";

import { tickedFormations, withoutDisbanded } from "@/lib/fleets-selection";

/** Ticks as the list makes them: the id and the leader code its row showed. */
const ticks = (...rows: [string, string][]) => new Map(rows);

const read = (...rows: [string, string][]) =>
  rows.map(([id, leaderCode]) => ({ id, leaderCode }));

describe("the ticked formations the bulk delete counts, names and deletes", () => {
  test("one the selection list has not read yet is still among them", () => {
    expect(
      tickedFormations(
        ticks(["a", "EX01"], ["new", "EX02"]),
        read(["a", "EX01"])
      )
    ).toEqual(read(["a", "EX01"], ["new", "EX02"]));
  });

  test("ordered by leader code, whatever order they were ticked in", () => {
    expect(
      tickedFormations(ticks(["b", "EX02"], ["a", "EX01"]), []).map((f) => f.id)
    ).toEqual(["a", "b"]);
  });

  test("the selection list's leader code wins over the row's", () => {
    expect(tickedFormations(ticks(["a", "EX01"]), read(["a", "EX09"]))).toEqual(
      read(["a", "EX09"])
    );
  });

  test("a formation nobody ticked is not among them", () => {
    expect(tickedFormations(ticks(), read(["a", "EX01"]))).toEqual([]);
  });
});

describe("a formation disbanded elsewhere", () => {
  const sel = ticks(["a", "EX01"], ["b", "EX02"]);

  test("loses its tick when the selection list drops it", () => {
    expect(
      withoutDisbanded(
        sel,
        read(["a", "EX01"], ["b", "EX02"]),
        read(["a", "EX01"])
      )
    ).toEqual(ticks(["a", "EX01"]));
  });

  test("one the list never had keeps it: it has only not been read yet", () => {
    expect(
      withoutDisbanded(sel, read(["a", "EX01"]), read(["a", "EX01"]))
    ).toBe(sel);
  });
});
