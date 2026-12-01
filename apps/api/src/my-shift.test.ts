/**
 * What the operator's own app says about the coming shift: a holder or a
 * spare, and why (docs/prd.md, Mobile app → Unit saya hari ini). Pure, so
 * every case is one line of facts; the facts themselves come from the same
 * rules the board and the slip apply.
 */

import { describe, expect, test } from "bun:test";

import {
  pickShift,
  standing,
  type PlanFacts,
  type StandingInput,
  withIdentity,
} from "./my-shift";

const seat = { unit: "DT101", area: "PIT A", bus: "BUS 1", fleet: "EX01" };
const BUILT = "1998-03-02T21:20:00.000Z";

const plan = (over: Partial<NonNullable<PlanFacts>> = {}): PlanFacts => ({
  unit: "DT101",
  active: true,
  breakdown: false,
  inAllocation: true,
  refusal: null,
  partnerRostered: false,
  seat,
  ...over,
});

const before = (over: Partial<StandingInput> = {}): StandingInput => ({
  notAllocated: null,
  rostered: true,
  plan: plan(),
  board: null,
  secondFingerOpen: false,
  ...over,
});

describe("before the board: the plan, provisional", () => {
  test("a holder of a unit the board is about", () => {
    expect(standing(before())).toEqual({
      phase: "plan",
      status: "holder",
      reason: null,
      refusal: null,
      planUnit: "DT101",
      seat: { ...seat, source: null, placedAt: null },
    });
  });

  test("a holder whose unit is broken down is a spare, and is told so", () => {
    expect(standing(before({ plan: plan({ breakdown: true }) }))).toMatchObject(
      { status: "spare", reason: "breakdown", planUnit: "DT101", seat: null }
    );
  });

  test("a holder whose unit is in no formation and not support is a spare", () => {
    expect(
      standing(before({ plan: plan({ inAllocation: false }) }))
    ).toMatchObject({ status: "spare", reason: "not-in-fleet", seat: null });
  });

  test("an inactive unit reads as out of the fleet, before its breakdown flag", () => {
    expect(
      standing(before({ plan: plan({ active: false, breakdown: true }) }))
    ).toMatchObject({ status: "spare", reason: "not-in-fleet" });
  });

  test("a holder the unit refuses (SIMPER, department) is a spare, with the board's own sentence", () => {
    const refusal = 'Tidak punya SIMPER "A2B"';
    expect(standing(before({ plan: plan({ refusal }) }))).toMatchObject({
      status: "spare",
      reason: "ineligible",
      refusal,
      seat: null,
    });
  });

  test("a partner rostered to the same shift is a warning, not a verdict", () => {
    expect(
      standing(before({ plan: plan({ partnerRostered: true }) }))
    ).toMatchObject({ status: "holder", reason: "partner-rostered", seat });
  });

  test("no plan seat at all is a spare", () => {
    expect(standing(before({ plan: null }))).toMatchObject({
      status: "spare",
      reason: "no-plan-seat",
      planUnit: null,
      seat: null,
    });
  });
});

describe("whoever the shift is not about", () => {
  test("not rostered to it reads as off, whatever the plan says", () => {
    expect(standing(before({ rostered: false }))).toEqual({
      phase: "plan",
      status: "off",
      reason: null,
      refusal: null,
      planUnit: "DT101",
      seat: null,
    });
  });

  test("somebody allocation is not about holds nothing, not SPARE", () => {
    expect(
      standing(before({ notAllocated: "position-not-allocated" }))
    ).toMatchObject({
      status: "not-allocated",
      reason: "position-not-allocated",
      seat: null,
    });
  });

  /* An Operator DT on standby was told "your position is not allocated"
     (2026-12-01): the reason is their status, and the app must say so. */
  test("a standby employee is not allocated because of their status", () => {
    expect(
      standing(before({ notAllocated: "employee-not-active" }))
    ).toMatchObject({
      status: "not-allocated",
      reason: "employee-not-active",
      seat: null,
    });
  });

  /* Off was hidden behind not-allocated: a standby operator, or anybody in a
     position outside allocation, read "Masuk Shift D" on their OFF day
     (2026-12-01). Not working today comes first, whoever they are. */
  test("not rostered reads off, even for somebody not allocated", () => {
    for (const notAllocated of [
      "employee-not-active",
      "position-not-allocated",
    ] as const)
      expect(standing(before({ notAllocated, rostered: false }))).toMatchObject(
        { status: "off", reason: null, seat: null }
      );
  });
});

describe("after the board: what the slip would say", () => {
  const after = (over: Partial<StandingInput>) =>
    before({ board: { generatedAt: BUILT, seat: null }, ...over });

  test("a holder the board kept shows the board's seat", () => {
    const boardSeat = { ...seat, area: "PIT B" };
    expect(
      standing(
        after({
          board: {
            generatedAt: BUILT,
            seat: { ...boardSeat, source: "plan", placedAt: null },
          },
        })
      )
    ).toMatchObject({ phase: "board", status: "holder", seat: boardSeat });
  });

  test("a spare's seat is held until the second finger, as the slip is", () => {
    const spareSeat = { ...seat, unit: "DT202" };
    expect(
      standing(
        after({
          board: {
            generatedAt: BUILT,
            seat: { ...spareSeat, source: "spare", placedAt: null },
          },
        })
      )
    ).toMatchObject({
      status: "spare",
      reason: "awaiting-second-finger",
      seat: null,
    });
    expect(
      standing(
        after({
          board: {
            generatedAt: BUILT,
            seat: { ...spareSeat, source: "spare", placedAt: null },
          },
          secondFingerOpen: true,
        })
      )
    ).toMatchObject({ status: "spare", reason: null, seat: spareSeat });
  });

  test("a hand placement waits for the second finger too", () => {
    expect(
      standing(
        after({
          board: {
            generatedAt: BUILT,
            seat: { ...seat, unit: "DT303", source: "manual", placedAt: null },
          },
        })
      )
    ).toMatchObject({ reason: "awaiting-second-finger", seat: null });
  });

  test("placed by hand on their own unit, after the second finger, they hold it", () => {
    expect(
      standing(
        after({
          board: {
            generatedAt: BUILT,
            seat: { ...seat, source: "manual", placedAt: null },
          },
          secondFingerOpen: true,
        })
      )
    ).toMatchObject({ status: "holder", seat });
  });

  test("not on the board: waiting before the second finger, then told", () => {
    expect(standing(after({}))).toMatchObject({
      status: "spare",
      reason: "awaiting-second-finger",
      seat: null,
    });
    expect(standing(after({ secondFingerOpen: true }))).toMatchObject({
      status: "spare",
      reason: "not-seated",
      seat: null,
    });
  });

  test("a seat shown says how it was given, and a hand placement when", () => {
    expect(
      standing(
        after({
          board: {
            generatedAt: BUILT,
            seat: { ...seat, source: "plan", placedAt: null },
          },
        })
      ).seat
    ).toEqual({ ...seat, source: "plan", placedAt: null });
    const placedAt = "1998-03-02T21:41:00.000Z";
    expect(
      standing(
        after({
          board: {
            generatedAt: BUILT,
            seat: { ...seat, unit: "DT303", source: "manual", placedAt },
          },
          secondFingerOpen: true,
        })
      ).seat
    ).toEqual({ ...seat, unit: "DT303", source: "manual", placedAt });
  });

  test("the plan's seat is nobody's placement yet", () => {
    expect(standing(before()).seat).toEqual({
      ...seat,
      source: null,
      placedAt: null,
    });
  });

  test("the plan no longer speaks once the board exists", () => {
    // A broken-down plan unit is the board's business now: the answer is
    // the board's, not the plan's reason.
    expect(
      standing(
        after({
          plan: plan({ breakdown: true }),
          board: {
            generatedAt: BUILT,
            seat: { ...seat, unit: "DT202", source: "spare", placedAt: null },
          },
          secondFingerOpen: true,
        })
      )
    ).toMatchObject({ phase: "board", reason: null, seat: { unit: "DT202" } });
  });
});

describe("which shift the app is about", () => {
  test("the running shift, when rostered to it", () => {
    expect(
      pickShift({ date: "2026-10-17", shift: "day" }, (s) => s.shift === "day")
    ).toEqual({ date: "2026-10-17", shift: "day" });
  });

  test("the night after a day shift the person is not on", () => {
    expect(
      pickShift(
        { date: "2026-10-17", shift: "day" },
        (s) => s.shift === "night"
      )
    ).toEqual({ date: "2026-10-17", shift: "night" });
  });

  test("the next morning, read the evening before", () => {
    expect(
      pickShift(
        { date: "2026-10-17", shift: "night" },
        (s) => s.date === "2026-10-18" && s.shift === "day"
      )
    ).toEqual({ date: "2026-10-18", shift: "day" });
  });

  test("rostered to neither: the running shift, which will read as off", () => {
    expect(
      pickShift({ date: "2026-10-31", shift: "night" }, () => false)
    ).toEqual({ date: "2026-10-31", shift: "night" });
  });

  test("the next day crosses a month end", () => {
    expect(
      pickShift(
        { date: "2026-10-31", shift: "night" },
        (s) => s.date === "2026-11-01"
      )
    ).toEqual({ date: "2026-11-01", shift: "day" });
  });
});

describe("a seat on the board outranks the roster", () => {
  test("placed by hand on a shift they are not rostered to, they see the seat", async () => {
    // A late arrival or a call-in reaches a unit only by hand (domain map,
    // Tickets); the app must not say "off" while the board says otherwise.
    expect(
      standing(
        before({
          rostered: false,
          board: {
            generatedAt: BUILT,
            seat: { ...seat, unit: "DT404", source: "manual", placedAt: null },
          },
          secondFingerOpen: true,
        })
      )
    ).toMatchObject({ status: "spare", seat: { unit: "DT404" } });
  });

  test("not rostered and not on the board is still off", () => {
    expect(
      standing(
        before({ rostered: false, board: { generatedAt: BUILT, seat: null } })
      )
    ).toMatchObject({ status: "off", seat: null });
  });
});

describe("the seat as the phone draws it", () => {
  const seat = {
    unit: "DT4023",
    area: "PIT 3",
    bus: "BUS 07",
    fleet: "EX1203",
    source: "plan" as const,
    placedAt: null,
  };
  const identity = {
    className: "REARDUMP100T",
    typeName: "REAR DUMP TRUCK",
    unitKind: "rear-dump-truck" as const,
    brandName: "KOMATSU",
    modelName: "HD785-7",
  };

  test("carries the unit's class, type, kind, brand and model beside the seat", () => {
    expect(withIdentity(seat, identity)).toEqual({ ...seat, ...identity });
  });

  test("a unit master data no longer knows reads null on each, not missing", () => {
    expect(withIdentity(seat, null)).toEqual({
      ...seat,
      className: null,
      typeName: null,
      unitKind: null,
      brandName: null,
      modelName: null,
    });
  });

  test("no seat stays no seat", () => {
    expect(withIdentity(null, identity)).toBeNull();
  });
});
