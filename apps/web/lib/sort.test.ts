import { describe, expect, test } from "bun:test";

import {
  nextSort,
  parseSort,
  serializeSort,
  type SortSpec,
} from "@universe/contracts";

const spec = {
  sleep: { first: "asc" },
  date: { first: "desc" },
} as const satisfies SortSpec;

describe("column sort grammar", () => {
  test("parses column.direction", () => {
    expect(parseSort(spec, "sleep.asc")).toEqual({
      column: "sleep",
      direction: "asc",
    });
    expect(parseSort(spec, "date.desc")).toEqual({
      column: "date",
      direction: "desc",
    });
  });

  test("anything malformed is no sort", () => {
    for (const raw of [
      undefined,
      null,
      "",
      "sleep",
      "sleep.",
      ".asc",
      "sleep.up",
      "sleep.ASC",
      "name.asc",
      "toString.asc",
      "sleep.asc.desc",
    ])
      expect(parseSort(spec, raw)).toBeNull();
  });

  test("serialises, and the default is nothing", () => {
    expect(serializeSort({ column: "date", direction: "asc" })).toBe(
      "date.asc"
    );
    expect(serializeSort(null)).toBeNull();
  });

  test("clicks go first direction, reverse, then back to the default", () => {
    const sleep1 = nextSort(spec, null, "sleep");
    expect(sleep1).toEqual({ column: "sleep", direction: "asc" });
    const sleep2 = nextSort(spec, sleep1, "sleep");
    expect(sleep2).toEqual({ column: "sleep", direction: "desc" });
    expect(nextSort(spec, sleep2, "sleep")).toBeNull();

    const date1 = nextSort(spec, null, "date");
    expect(date1).toEqual({ column: "date", direction: "desc" });
    expect(nextSort(spec, date1, "date")).toEqual({
      column: "date",
      direction: "asc",
    });
  });

  test("another column starts at its own first direction", () => {
    expect(
      nextSort(spec, { column: "sleep", direction: "desc" }, "date")
    ).toEqual({ column: "date", direction: "desc" });
  });
});
