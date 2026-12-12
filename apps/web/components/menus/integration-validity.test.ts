import { describe, expect, test } from "bun:test";

import { INTEGRATION_ENDING_WINDOW_DAYS } from "@universe/contracts";

import { id } from "@/lib/i18n/id";

import {
  addYears,
  defaultValidity,
  validityBody,
  validityProblem,
  validityState,
} from "./integration-validity";

const TODAY = "2026-10-09";

/* The words the field shows, in Indonesian — what the owner signed off on. */
const problemText = (...args: Parameters<typeof validityProblem>) => {
  const key = validityProblem(...args);
  return key ? id[key] : null;
};

describe("the warning window the badge shares with the API's Status filter", () => {
  const endingIn = (days: number) =>
    validityState(
      "2026-10-01",
      new Date(Date.parse(`${TODAY}T00:00:00Z`) + days * 86_400_000)
        .toISOString()
        .slice(0, 10),
      TODAY
    );

  test("ending reaches exactly the window's last day, no further", () => {
    expect(endingIn(INTEGRATION_ENDING_WINDOW_DAYS).kind).toBe("soon");
    expect(endingIn(INTEGRATION_ENDING_WINDOW_DAYS + 1).kind).toBe("valid");
  });

  test("the window is the two weeks the owner named", () => {
    expect(INTEGRATION_ENDING_WINDOW_DAYS).toBe(14);
  });
});

describe("validityState", () => {
  test("a token with no end and a start already reached never expires", () => {
    expect(validityState("2026-10-09", null, TODAY)).toEqual({
      kind: "never",
    });
  });

  test("well before its end it is simply valid", () => {
    expect(validityState("2026-10-01", "2026-12-08", TODAY)).toEqual({
      kind: "valid",
      daysLeft: 60,
    });
  });

  test("two weeks or less before the end is flagged", () => {
    expect(validityState("2026-10-01", "2026-10-23", TODAY)).toEqual({
      kind: "soon",
      daysLeft: 14,
    });
  });

  test("its last day is still a day left — the end is inclusive", () => {
    expect(validityState("2026-10-01", "2026-10-09", TODAY)).toEqual({
      kind: "soon",
      daysLeft: 0,
    });
  });

  test("the day after the end is expired", () => {
    expect(validityState("2026-09-01", "2026-10-08", TODAY)).toEqual({
      kind: "expired",
    });
  });

  test("before the start it is scheduled, whatever the end", () => {
    expect(validityState("2026-10-12", "2027-10-12", TODAY)).toEqual({
      kind: "scheduled",
      startsIn: 3,
    });
    expect(validityState("2026-10-12", null, TODAY)).toEqual({
      kind: "scheduled",
      startsIn: 3,
    });
  });
});

describe("addYears", () => {
  test("moves the date a year on", () => {
    expect(addYears("2026-10-09", 1)).toBe("2027-10-09");
  });

  test("29 February lands on the last day of February", () => {
    expect(addYears("2028-02-29", 1)).toBe("2029-02-28");
  });
});

describe("the form's dates", () => {
  test("start today and end a year on, by default", () => {
    expect(defaultValidity(TODAY)).toEqual({
      validFrom: "2026-10-09",
      validUntil: "2027-10-09",
      noEnd: false,
    });
  });

  test("no end sends null, whatever the end field still holds", () => {
    expect(
      validityBody({
        validFrom: TODAY,
        validUntil: "2027-10-09",
        noEnd: true,
      })
    ).toEqual({ validFrom: TODAY, validUntil: null });
  });

  test("an end before the start, or already past, is a problem", () => {
    const base = { validFrom: TODAY, noEnd: false };
    expect(problemText({ ...base, validUntil: "2026-10-01" }, TODAY)).toBe(
      "Tanggal akhir tidak boleh sebelum tanggal mulai"
    );
    expect(
      problemText(
        { validFrom: "2026-09-01", validUntil: "2026-10-08", noEnd: false },
        TODAY
      )
    ).toBe("Tanggal akhir sudah lewat");
    expect(problemText({ ...base, validUntil: "" }, TODAY)).toBe(
      "Isi tanggal akhir, atau centang Tanpa batas"
    );
    expect(problemText({ ...base, validUntil: "2027-10-09" }, TODAY)).toBe(
      null
    );
    expect(problemText({ ...base, validUntil: "", noEnd: true }, TODAY)).toBe(
      null
    );
  });

  test("a start is always needed", () => {
    expect(
      problemText({ validFrom: "", validUntil: "", noEnd: true }, TODAY)
    ).toBe("Isi tanggal mulai");
  });
});
