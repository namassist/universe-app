/**
 * What a scanned ID card says, beyond what the register stores verbatim.
 *
 * The two answers here are the ones the route works out rather than reads: the
 * place the muster sent this person today, and the qualifications line. Both
 * follow the rules the printed slip already follows, so a card held up at the
 * gate and the paper in the same hand cannot disagree.
 *
 * Pure, so the tests never have to arrange a board or a clock.
 */

import type { NotAllocatedReason } from "../../not-allocated";
import type { Seat } from "./rules";
import type { SpareRide } from "../../spare-ride";

/**
 * Whose word the card's unit is: the board's (`board`, or `manual` for a hand
 * placement on it), or only the plan's while the shift has no board yet. The
 * app says "Rencana, belum final" for `plan`, as the operator's Home does.
 */
export type UnitSource = "board" | "manual" | "plan";

/**
 * Why the card names no unit: not working on the shift (`off`), or not in
 * the running for one at all — the same reasons, in the same order, as the
 * operator's own Home (`standing`).
 */
export type UnitReason = "off" | NotAllocatedReason;

export type CardSeat = {
  /** A unit code, "SPARE", or null when the card names none. */
  unit: string | null;
  area: string | null;
  bus: string | null;
  /** Null exactly when `unit` is. */
  unitSource: UnitSource | null;
  /** Set exactly when `unit` is null. */
  unitReason: UnitReason | null;
};

const nothing = (unitReason: UnitReason): CardSeat => ({
  unit: null,
  area: null,
  bus: null,
  unitSource: null,
  unitReason,
});

/**
 * Where the card sends somebody, on the shift the card is about.
 *
 * Somebody not rostered to that shift — off, travelling, on leave — holds
 * neither SPARE nor their standing unit: the board never takes them (owner,
 * 2026-11-30). Only a seat the board itself gave them, a hand placement for
 * a call-in, still stands. A seat is its own unit, area and bus. Without one,
 * an operator the board could have used — active, in a position allocation is
 * about — reads SPARE with the pool's buses and where they wait, exactly as
 * the slip prints it (owner, 2026-09-15); final once the shift's board exists,
 * the plan's word before. Everybody else holds nothing, and the card says why:
 * a standby operator and a mechanic were never in the running for a unit, and
 * a supervisor has to tell the two apart (2026-12-01).
 */
export function cardSeat(input: {
  placed: { seat: Seat; source: UnitSource } | null;
  rostered: boolean;
  /** Null when allocation is about this person: `notAllocatedReason`. */
  notAllocated: NotAllocatedReason | null;
  boardBuilt: boolean;
  ride: SpareRide | null;
}): CardSeat {
  const { placed } = input;
  /* A seat on the board outranks the roster — a call-in reaches a unit only
     by hand — exactly as the operator's Home reads it (`standing`). The plan's
     seat does not: the board never takes somebody off today. */
  if (placed && (input.rostered || placed.source !== "plan"))
    return {
      unit: placed.seat.unit,
      area: placed.seat.area,
      bus: placed.seat.bus,
      unitSource: placed.source,
      unitReason: null,
    };
  if (!input.rostered) return nothing("off");
  if (input.notAllocated) return nothing(input.notAllocated);
  return {
    unit: "SPARE",
    area: input.ride?.area ?? null,
    bus: input.ride?.buses.join(", ") || null,
    unitSource: input.boardBuilt ? "board" : "plan",
    unitReason: null,
  };
}

/**
 * The qualifications — the simper *codes* a person holds.
 *
 * Not the permit type (`F`/`P`): a card is read to see which machines this
 * person may be given, and that is what the codes say. A list rather than one
 * line, because the card shows them as chips and an operator holding ten of
 * them is the normal case; empty when the register holds none, which the
 * screen dashes like every other value it does not have.
 */
export function simperCodes(skills: { name: string }[]): string[] {
  return skills.map((s) => s.name);
}

/** How many days after today the card lists (owner, 2026-11-30). */
export const UPCOMING_DAYS = 3;

/** The `n` dates after `date`, as "YYYY-MM-DD", whatever the calendar does. */
export function nextDates(date: string, n: number): string[] {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Array.from({ length: n }, (_, i) =>
    new Date(Date.UTC(y, m - 1, d + i + 1)).toISOString().slice(0, 10)
  );
}

export type UpcomingDay = { date: string; code: string };

/**
 * The roster's own words for the days after `date`, in date order.
 *
 * Raw codes (`D`, `N`, `OFF`, `CR`…), exactly as `roster` is: the app words
 * "Besok" or "Ganti shift" itself. A day the roster does not state is left out
 * rather than guessed, because a supervisor decides on what this says.
 */
export function upcomingRoster(
  date: string,
  rows: UpcomingDay[],
  days = UPCOMING_DAYS
): UpcomingDay[] {
  const wanted = new Set(nextDates(date, days));
  return rows
    .filter((r) => wanted.has(r.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ date: d, code }) => ({ date: d, code }));
}
