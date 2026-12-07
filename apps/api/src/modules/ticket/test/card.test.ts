/**
 * The ID card's own decisions, without a database.
 *
 * Where the card sends somebody, and what the simper line reads — the two
 * answers the route assembles rather than reads.
 *
 *   bun --env-file=.env test src/modules/ticket/test/card.test.ts
 */

import { describe, expect, test } from "bun:test";

import { cardSeat, nextDates, simperCodes, upcomingRoster } from "../card";

const seat = {
  unit: "RD5061",
  bus: "UD BU 04",
  fleet: "KU2",
  area: "PONDOK KASTURI",
};

/** A rostered, allocatable operator, before any board — the usual scan. */
const base = {
  placed: null,
  rostered: true,
  notAllocated: null,
  boardBuilt: false,
  ride: null,
};

describe("where the card sends somebody", () => {
  test("a board seat reads as its unit, area and bus, and says it is final", () => {
    expect(
      cardSeat({ ...base, boardBuilt: true, placed: { seat, source: "board" } })
    ).toEqual({
      unit: "RD5061",
      area: "PONDOK KASTURI",
      bus: "UD BU 04",
      unitSource: "board",
      unitReason: null,
    });
  });

  /* Before the board the seat is the plan's, and the card says so: the app
     words it "Rencana, belum final", as the operator's own Home does. */
  test("a plan seat says it is only the plan", () => {
    expect(cardSeat({ ...base, placed: { seat, source: "plan" } })).toEqual({
      unit: "RD5061",
      area: "PONDOK KASTURI",
      bus: "UD BU 04",
      unitSource: "plan",
      unitReason: null,
    });
  });

  test("a seat placed by hand says so", () => {
    expect(
      cardSeat({
        ...base,
        boardBuilt: true,
        placed: { seat, source: "manual" },
      }).unitSource
    ).toBe("manual");
  });

  test("an operator the board left over reads SPARE, with the pool's ride", () => {
    expect(
      cardSeat({
        ...base,
        boardBuilt: true,
        ride: { buses: ["BU 01", "BU 02"], area: "POOL" },
      })
    ).toEqual({
      unit: "SPARE",
      area: "POOL",
      bus: "BU 01, BU 02",
      unitSource: "board",
      unitReason: null,
    });
  });

  /* No board yet: a rostered operator with no plan seat is where the spares
     will come from, but nothing is decided. */
  test("SPARE before the board is only the plan's", () => {
    expect(cardSeat(base)).toEqual({
      unit: "SPARE",
      area: null,
      bus: null,
      unitSource: "plan",
      unitReason: null,
    });
  });

  /* A mechanic or a payroll officer holds no unit and is not a spare: the
     board never considers them, and calling them SPARE would say the muster
     had left them over. */
  test("somebody allocation is not about holds nothing", () => {
    expect(
      cardSeat({
        ...base,
        notAllocated: "position-not-allocated" as const,
        ride: { buses: ["BU 01"], area: "POOL" },
      })
    ).toEqual({
      unit: null,
      area: null,
      bus: null,
      unitSource: null,
      unitReason: "position-not-allocated",
    });
  });

  /* An Operator DT on standby: the board never seats them, and the card says
     why, so a supervisor can tell standby from a position outside allocation
     (2026-12-01). */
  test("a standby employee holds nothing, and the card says it is their status", () => {
    expect(
      cardSeat({ ...base, notAllocated: "employee-not-active" as const })
    ).toEqual({
      unit: null,
      area: null,
      bus: null,
      unitSource: null,
      unitReason: "employee-not-active",
    });
  });

  /* Not working today comes first, as on the operator's own Home. */
  test("off is named before not-allocated", () => {
    expect(
      cardSeat({
        ...base,
        rostered: false,
        notAllocated: "employee-not-active" as const,
      }).unitReason
    ).toBe("off");
  });

  /* Off, travelling, on leave: the board never takes them, so neither SPARE
     nor their standing unit is the card's to say (owner, 2026-11-30). */
  test("somebody not rostered to the shift holds nothing, not SPARE", () => {
    expect(
      cardSeat({
        ...base,
        rostered: false,
        boardBuilt: true,
        ride: { buses: ["BU 01"], area: "POOL" },
      })
    ).toEqual({
      unit: null,
      area: null,
      bus: null,
      unitSource: null,
      unitReason: "off",
    });
  });

  test("not rostered, the plan's seat is not theirs today", () => {
    expect(
      cardSeat({ ...base, rostered: false, placed: { seat, source: "plan" } })
    ).toEqual({
      unit: null,
      area: null,
      bus: null,
      unitSource: null,
      unitReason: "off",
    });
  });

  /* A call-in reaches a unit only by hand, and the board's word outranks the
     roster — as the operator's own Home reads it. */
  test("not rostered, a seat the board gave them still stands", () => {
    for (const source of ["manual", "board"] as const)
      expect(
        cardSeat({
          ...base,
          rostered: false,
          boardBuilt: true,
          placed: { seat, source },
        })
      ).toEqual({
        unit: "RD5061",
        area: "PONDOK KASTURI",
        bus: "UD BU 04",
        unitSource: source,
        unitReason: null,
      });
  });
});

describe("the simper codes", () => {
  test("every qualification the register holds, in its own words", () => {
    expect(simperCodes([{ name: "EXC 2600" }, { name: "OHT 777" }])).toEqual([
      "EXC 2600",
      "OHT 777",
    ]);
  });

  /* A list rather than one line: the card shows them as chips, and an
     operator holding ten of them is the normal case. */
  test("no qualification at all is an empty list, for the card to dash", () => {
    expect(simperCodes([])).toEqual([]);
  });
});

describe("the days after today on a card", () => {
  test("three dates follow the shift's own, across a month and a year", () => {
    expect(nextDates("2026-10-23", 3)).toEqual([
      "2026-10-24",
      "2026-10-25",
      "2026-10-26",
    ]);
    expect(nextDates("2026-12-30", 3)).toEqual([
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
    ]);
  });

  test("lists the codes the roster states, in date order, as written", () => {
    const rows = [
      { date: "2026-10-26", code: "N" },
      { date: "2026-10-24", code: "D" },
      { date: "2026-10-25", code: "OFF" },
    ];
    expect(upcomingRoster("2026-10-23", rows)).toEqual([
      { date: "2026-10-24", code: "D" },
      { date: "2026-10-25", code: "OFF" },
      { date: "2026-10-26", code: "N" },
    ]);
  });

  test("a day the roster says nothing about is left out, never invented", () => {
    const rows = [{ date: "2026-10-26", code: "N" }];
    expect(upcomingRoster("2026-10-23", rows)).toEqual([
      { date: "2026-10-26", code: "N" },
    ]);
    expect(upcomingRoster("2026-10-23", [])).toEqual([]);
  });

  test("a row outside the three days is ignored", () => {
    const rows = [
      { date: "2026-10-23", code: "D" },
      { date: "2026-10-27", code: "D" },
    ];
    expect(upcomingRoster("2026-10-23", rows)).toEqual([]);
  });
});
