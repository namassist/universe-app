import { describe, expect, test } from "bun:test";

import {
  firstInvalidEntryField,
  isBatchDirty,
  issuesByEntry,
  rosterCorrectionReturnTo,
  siteToday,
  validateEntry,
} from "@/lib/roster-correction-form-rules";

describe("rosterCorrectionReturnTo", () => {
  test("keeps the list view it was given", () => {
    expect(rosterCorrectionReturnTo("/roster-correction?q=budi&page=2")).toBe(
      "/roster-correction?q=budi&page=2"
    );
  });
  test("falls back to the bare list", () => {
    for (const raw of [
      undefined,
      ["/roster-correction"],
      "https://evil.test/roster-correction",
      "//evil.test",
      "/roster-correction/new",
      "/employees",
    ])
      expect(rosterCorrectionReturnTo(raw)).toBe("/roster-correction");
  });
});

describe("validateEntry", () => {
  test("no person and a short reason are both marked", () => {
    expect(
      validateEntry({ personNik: null, batchNiks: [], reason: " ab " })
    ).toEqual({ person: "required", reason: "short" });
  });
  test("a person already in the batch is a duplicate", () => {
    expect(
      validateEntry({ personNik: "1", batchNiks: ["1"], reason: "sakit" })
    ).toEqual({ person: "duplicate" });
  });
  test("a good entry has no errors", () => {
    expect(
      validateEntry({ personNik: "2", batchNiks: ["1"], reason: "abc" })
    ).toEqual({});
  });
});

describe("firstInvalidEntryField", () => {
  test("person comes before reason", () => {
    expect(
      firstInvalidEntryField({ reason: "short", person: "required" })
    ).toBe("person");
    expect(firstInvalidEntryField({ reason: "short" })).toBe("reason");
    expect(firstInvalidEntryField({})).toBeNull();
  });
});

describe("isBatchDirty", () => {
  test("clean only when nothing is built or typed", () => {
    expect(
      isBatchDirty({ entryCount: 0, hasPerson: false, reason: "  " })
    ).toBe(false);
    expect(isBatchDirty({ entryCount: 1, hasPerson: false, reason: "" })).toBe(
      true
    );
    expect(isBatchDirty({ entryCount: 0, hasPerson: true, reason: "" })).toBe(
      true
    );
    expect(isBatchDirty({ entryCount: 0, hasPerson: false, reason: "x" })).toBe(
      true
    );
  });
});

describe("siteToday", () => {
  test("is the local calendar date, zero padded", () => {
    expect(siteToday(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});

describe("issuesByEntry", () => {
  test("maps entry issues by index and ignores the rest", () => {
    const error = {
      value: {
        issues: [
          { field: "entries.1.code", message: "bad" },
          { field: "date", message: "x" },
        ],
      },
    };
    expect([...issuesByEntry(error)]).toEqual([[1, "bad"]]);
    expect(issuesByEntry(null).size).toBe(0);
  });

  test("reads the list from `errors` too", () => {
    const error = {
      value: { errors: [{ field: "entries.2.code", message: "bad" }] },
    };
    expect([...issuesByEntry(error)]).toEqual([[2, "bad"]]);
  });
});
