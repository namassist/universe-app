/**
 * Reading a configured time out of the master timeline.
 *
 * One place, because two very different questions ask it and they must not
 * drift into two answers: the pass rule needs the `finger-in` gate, and the
 * fleet wall needs the `ftw-ingest` one that opens a shift's changeover.
 *
 * `null` — a missing or switched-off stage — is always a refusal, never a
 * default. The whole reason the schedule is a table is that moving a time is
 * an operational decision; a constant in code would quietly overrule it, and
 * both possible defaults are wrong in a way nobody sees.
 */

import { and, eq } from "drizzle-orm";
import type { ShiftKind, TimelineAction } from "@universe/contracts";

import { db, schema } from "../../db/index";

export async function stageTimeOf(
  action: TimelineAction,
  shift: ShiftKind
): Promise<string | null> {
  const [row] = await db
    .select({ at: schema.timelineStages.at })
    .from(schema.timelineStages)
    .where(
      and(
        eq(schema.timelineStages.action, action),
        eq(schema.timelineStages.shift, shift),
        eq(schema.timelineStages.active, true)
      )
    )
    .limit(1);
  return row?.at ?? null;
}

/**
 * A stage's time as a screen names it, "HH:MM" — the one trim every gate the
 * phone and the walls show goes through.
 */
export async function stageClock(
  action: TimelineAction,
  shift: ShiftKind
): Promise<string | null> {
  return (await stageTimeOf(action, shift))?.slice(0, 5) ?? null;
}

/**
 * A shift's gates as the phone draws its timeline, "HH:MM" each, or null
 * where the timeline has no active stage. The pulls that run in between
 * (`ftw-ingest`) is machinery nobody waits on, so it is not here. The one
 * exception is `finger-ingest` (owner, 2026-11-30): it is when the first finger
 * opens, and the phone says so on the "today" card.
 */
export type ShiftGateTimes = {
  rosterIngest: string | null;
  shiftStart: string | null;
  /** `finger-ingest`: when the first finger opens. */
  fingerIngest: string | null;
  ftwDeadline: string | null;
  fingerIn: string | null;
  /** `spare-validate`: when the board is due to be built. */
  board: string | null;
  secondFinger: string | null;
  busDepart: string | null;
};

/**
 * One reading for both `/me/shift` and the fleet wall, so the two can never
 * name a gate differently.
 */
export async function shiftGateTimes(
  shift: ShiftKind
): Promise<ShiftGateTimes> {
  const at = (action: TimelineAction) => stageClock(action, shift);
  const [
    rosterIngest,
    shiftStart,
    fingerIngest,
    ftwDeadline,
    fingerIn,
    board,
    secondFinger,
    busDepart,
  ] = await Promise.all([
    at("roster-ingest"),
    at("shift-start"),
    at("finger-ingest"),
    at("ftw-deadline"),
    at("finger-in"),
    at("spare-validate"),
    at("finger-second"),
    at("bus-depart"),
  ]);
  return {
    rosterIngest,
    shiftStart,
    fingerIngest,
    ftwDeadline,
    fingerIn,
    board,
    secondFinger,
    busDepart,
  };
}

/**
 * The gate each pull runs until.
 *
 * A pull window is not a duration somebody chose; it is the span between a
 * source becoming worth asking and the moment its answer stops mattering.
 * That second moment is already on the timeline — it is the deadline the
 * readings are judged against — so the window is read from it rather than
 * configured beside it. Move a deadline on the Timeline screen and its pull
 * follows; there is no second number left behind to be forgotten.
 */
const CLOSED_BY: Partial<Record<TimelineAction, TimelineAction>> = {
  "ftw-ingest": "ftw-deadline",
  "finger-ingest": "finger-in",
};

/**
 * When a pull window should stop, as a moment on `now`'s own day.
 *
 * `null` for anything this cannot answer — an action that closes no window, a
 * stage carrying no shift, a deadline missing or switched off. Unlike the rest
 * of this module, the caller is expected to *fall back* on a null rather than
 * refuse: a window that declined to open would leave the readings tables empty
 * and take the shift's board down with them, which is a far worse answer than
 * the fixed span it replaced.
 *
 * Same day throughout, because every stage a shift owns sits inside one: the
 * night gates run 16:00 to 17:30, not across midnight. A timeline configured
 * to straddle it would yield an end already past, which pulls once — a
 * degradation, and a visible one, rather than a wrong answer.
 */
export async function pullClosesAt(
  action: TimelineAction,
  shift: ShiftKind | null,
  now = new Date()
): Promise<Date | null> {
  const closes = CLOSED_BY[action];
  if (!closes || !shift) return null;
  const at = await stageTimeOf(closes, shift);
  if (!at) return null;

  const [hours = "0", minutes = "0", seconds = "0"] = at.split(":");
  const end = new Date(now);
  end.setHours(Number(hours), Number(minutes), Number(seconds), 0);
  return end;
}

/**
 * The date of a shift's next start after `now`, from its start time "HH:MM:SS"
 * (`shiftGates`). Every other stage is about the shift whose day it sits in;
 * `plan-notice` is the one about a shift still to come: fired at 19:00 on the
 * 5th, the day shift it announces starts at 04:00 on the 6th, and so does the
 * night shift that started at 16:00 on the 5th. A start at `now`'s very
 * minute has begun, so it is the next day's that is announced.
 */
export function nextStartDate(startClock: string, now: Date): string {
  const [hours = "0", minutes = "0", seconds = "0"] = startClock.split(":");
  const start = new Date(now);
  start.setHours(Number(hours), Number(minutes), Number(seconds), 0);
  if (start.getTime() <= now.getTime()) start.setDate(start.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())}`;
}

/** Both shifts' times for one stage — what the wall needs to place `now`. */
export async function stageGates(
  action: TimelineAction
): Promise<{ day: string | null; night: string | null }> {
  const [day, night] = await Promise.all([
    stageTimeOf(action, "day"),
    stageTimeOf(action, "night"),
  ]);
  return { day, night };
}

/**
 * When each shift takes over the walls.
 *
 * `shift-start` if the timeline names it, `ftw-ingest` otherwise. The fallback
 * is the whole point: this used to *be* `ftw-ingest`, so an installation that
 * has not added the new stages keeps the changeover it already had, and the
 * release changes nothing until somebody decides it should.
 *
 * Both halves or neither. A timeline carrying only the night `shift-start`
 * would otherwise pair it with the morning's FTW pull — a boundary assembled
 * from two different intentions, which is exactly the kind of half-answer the
 * rest of this module refuses to invent.
 */
export async function shiftGates(): Promise<{
  day: string | null;
  night: string | null;
}> {
  const named = await stageGates("shift-start");
  if (named.day && named.night) {
    halfConfigured = false;
    return named;
  }
  warnIfHalfConfigured(named);
  return stageGates("ftw-ingest");
}

/**
 * Whether the half-configured warning has already been given.
 *
 * The walls poll this several times a minute, so a bare `console.warn` would
 * bury the log. Warn on entering the state and stay quiet while it lasts —
 * and clear the flag on the way out, so configuring it wrongly a second time
 * says so a second time.
 */
let halfConfigured = false;

/**
 * One stage without its partner is the quiet failure this whole module exists
 * to avoid: the timeline shows a changeover, the scheduler logs it firing, and
 * the walls go on using a time nobody set. Nothing else would say so.
 */
function warnIfHalfConfigured(named: {
  day: string | null;
  night: string | null;
}): void {
  const half = Boolean(named.day) !== Boolean(named.night);
  if (!half) {
    halfConfigured = false;
    return;
  }
  if (halfConfigured) return;
  halfConfigured = true;
  const missing = named.day ? "night" : "day";
  console.warn(
    `[timeline] a "shift-start" stage is set for one shift but not the other ` +
      `(${missing} is missing), so it is ignored and the displays keep ` +
      `turning over at "ftw-ingest". Add the ${missing} half to use it.`
  );
}
