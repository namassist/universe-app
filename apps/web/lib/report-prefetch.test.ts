import { describe, expect, test } from "bun:test";

import type { ReportKind } from "@universe/contracts";

import { reportQueryOptions } from "@/lib/queries/reports";
import { reportListState, reportQuery } from "@/lib/report-url-state";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (kind: ReportKind, query: string | Record<string, string>) => [
  ...reportQueryOptions(
    kind,
    reportQuery(
      kind,
      reportListState(kind).parse(
        typeof query === "string" ? new URLSearchParams(query) : query
      )
    )
  ).queryKey,
];

describe("a report's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(keyOf("final-validation", { date: "yesterday", page: "2" })).toEqual(
      keyOf("final-validation", "date=yesterday&page=2")
    );
  });

  test("relative values stay unresolved in the key", () => {
    expect(keyOf("final-validation", "date=yesterday&shift=in.night")).toEqual([
      "reports",
      "list",
      "final-validation",
      { date: "yesterday", shift: "in.night", page: 1, pageSize: 10 },
    ]);
  });

  test("Posisi is part of the key, as the URL spells it", () => {
    const query = keyOf("final-validation", { position: "notin.p1,p2" });
    expect(query).toEqual(keyOf("final-validation", "position=notin.p1%2Cp2"));
    expect(query[3]).toEqual({
      position: "notin.p1,p2",
      page: 1,
      pageSize: 10,
    });
  });

  test("each report has its own", () => {
    expect(keyOf("operator-no-ftw", "")).not.toEqual(
      keyOf("operator-no-finger", "")
    );
  });
});
