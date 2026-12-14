import { describe, expect, test } from "bun:test";

import {
  attendanceQuery,
  attendanceListState as list,
} from "@/lib/attendance-url-state";
import { attendanceQueryOptions } from "@/lib/queries/readiness";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) =>
  attendanceQueryOptions(
    attendanceQuery(
      list.parse(typeof query === "string" ? new URLSearchParams(query) : query)
    )
  ).queryKey;

describe("Attendance's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(keyOf({ date: "last.7", roster: "all", page: "2" })).toEqual(
      keyOf("date=last.7&roster=all&page=2")
    );
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("date=today&roster=in.now&page=1&pageSize=10")).toEqual(
      keyOf("")
    );
    expect(keyOf("date=bogus&page=0&sort=bogus")).toEqual(keyOf(""));
  });

  test("another view is another key; relative values stay unresolved in it", () => {
    expect(keyOf("roster=all")).not.toEqual(keyOf(""));
    expect(keyOf("q=a")).not.toEqual(keyOf(""));
    expect(keyOf("sort=in.asc")).not.toEqual(keyOf(""));
    expect(keyOf("status=in.late")).not.toEqual(keyOf(""));
    expect([...keyOf("date=yesterday")]).toEqual([
      "attendance",
      "list",
      { date: "yesterday", page: 1, pageSize: 10 },
    ]);
  });

  test("a sync's invalidation by the root reaches the list", () => {
    expect(keyOf("")[0]).toBe("attendance");
  });
});

describe("Attendance's choices", () => {
  test("the prefetch reads the selection lists the screen reads", async () => {
    const { ATTENDANCE_CATALOGUES } = await import("@/lib/attendance-prefetch");
    const { masterOptionsKey } = await import("@/lib/queries/master");
    expect(ATTENDANCE_CATALOGUES.map(masterOptionsKey)).toEqual([
      ["master", "departemen", "options"],
      ["master", "jabatan", "options"],
      ["master", "perusahaan", "options"],
    ]);
  });
});
