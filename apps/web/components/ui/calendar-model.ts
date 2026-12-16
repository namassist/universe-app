/*
 * The calendar's logic, kept apart from its markup so it can be tested: the
 * Monday-first month grid and the click-state machine that turns clicks into
 * a single day or a range. Dates are ISO calendar dates (`YYYY-MM-DD`), never
 * `Date` objects, so no timezone can shift a day. No wording lives here.
 */

/** A month; `month` is 0-11. */
export type Month = { year: number; month: number };

export type Cell = {
  /** The day as an ISO date. */
  iso: string;
  day: number;
  /** False for the leading and trailing days of neighbouring months. */
  inMonth: boolean;
};

const pad = (n: number) => String(n).padStart(2, "0");

export const toIso = (year: number, month: number, day: number): string => {
  // Date.UTC normalises month and day overflow (month 12 is January next year).
  const d = new Date(Date.UTC(year, month, day));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export const monthOf = (iso: string): Month => ({
  year: Number(iso.slice(0, 4)),
  month: Number(iso.slice(5, 7)) - 1,
});

/** The month `n` months from `m`, across year boundaries. */
export function shiftMonth(m: Month, n: number): Month {
  const at = m.year * 12 + m.month + n;
  return { year: Math.floor(at / 12), month: ((at % 12) + 12) % 12 };
}

/** Six Monday-first weeks, so the calendar never changes height. */
export function monthGrid(m: Month): Cell[][] {
  const firstDow = new Date(Date.UTC(m.year, m.month, 1)).getUTCDay();
  const lead = (firstDow + 6) % 7; // Monday = 0
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, dow) => {
      const iso = toIso(m.year, m.month, 1 - lead + week * 7 + dow);
      const inMonth = monthOf(iso).month === m.month;
      return { iso, day: Number(iso.slice(8, 10)), inMonth };
    })
  );
}

/** Days outside an optional min/max cannot be picked. */
export const isDisabled = (iso: string, min?: string, max?: string): boolean =>
  (min !== undefined && iso < min) || (max !== undefined && iso > max);

const lastDayOf = (m: Month): number =>
  new Date(Date.UTC(m.year, m.month + 1, 0)).getUTCDate();

/** A month the month grid cannot pick: every one of its days is out of bounds. */
export const monthOutOfRange = (
  m: Month,
  min?: string,
  max?: string
): boolean =>
  (min !== undefined && toIso(m.year, m.month, lastDayOf(m)) < min) ||
  (max !== undefined && toIso(m.year, m.month, 1) > max);

/**
 * `m`, or the month of the bound it lies past: where the month grid opens, so
 * a view the day arrows took beyond the bounds never strands it in a year
 * with nothing to pick.
 */
export function clampMonth(m: Month, min?: string, max?: string): Month {
  if (min !== undefined && toIso(m.year, m.month, lastDayOf(m)) < min)
    return monthOf(min);
  if (max !== undefined && toIso(m.year, m.month, 1) > max) return monthOf(max);
  return m;
}

/** A year the year stepper cannot reach: no day of it is within bounds. */
export const yearOutOfRange = (
  year: number,
  min?: string,
  max?: string
): boolean =>
  (min !== undefined && toIso(year, 11, 31) < min) ||
  (max !== undefined && toIso(year, 0, 1) > max);

/**
 * The day of `m` at the same day of the month as `iso`, its last day when the
 * month is shorter, and then pulled inside min/max: where the focus goes when
 * the view moves to `m`.
 */
export function sameDayIn(
  iso: string,
  m: Month,
  min?: string,
  max?: string
): string {
  const day = Math.min(Number(iso.slice(8, 10)), lastDayOf(m));
  const at = toIso(m.year, m.month, day);
  if (min !== undefined && at < min) return min;
  if (max !== undefined && at > max) return max;
  return at;
}

/**
 * The focus (the one day Tab enters the grid on) kept on the two months shown
 * from `view`: a day off them moves to the nearer one, so the arrows never
 * leave the grid without a tab stop.
 */
export function focusInView(
  focus: string,
  view: Month,
  min?: string,
  max?: string
): string {
  const at = (m: Month) => m.year * 12 + m.month;
  const f = at(monthOf(focus));
  if (f < at(view)) return sameDayIn(focus, view, min, max);
  if (f > at(view) + 1) return sameDayIn(focus, shiftMonth(view, 1), min, max);
  return focus;
}

/**
 * Where a key moves the focus in the month grid (three columns, four rows):
 * arrows by a month or a row, Home/End to the year's ends. Walking off the
 * grid changes the year. Null for a key that is not a move.
 */
export function stepMonthPicker(m: Month, key: string): Month | null {
  const step: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -3,
    ArrowDown: 3,
    Home: -m.month,
    End: 11 - m.month,
  };
  const n = step[key];
  return n === undefined ? null : shiftMonth(m, n);
}

/** `start` alone is a pending start; both make a range, always ordered. */
export type Selection = { start: string | null; end: string | null };

export const NO_SELECTION: Selection = { start: null, end: null };

/**
 * The next selection after a click. The first click is a pending start; the
 * second completes a range (a reversed pair is normalised; the same day twice
 * is a one-day range); a click after a completed range starts over. A disabled
 * day changes nothing. A `single` calendar picks one day: each click replaces
 * the last.
 */
export function clickDay(
  sel: Selection,
  iso: string,
  min?: string,
  max?: string,
  single?: boolean
): Selection {
  if (isDisabled(iso, min, max)) return sel;
  if (single) return { start: iso, end: iso };
  if (sel.start === null || sel.end !== null) return { start: iso, end: null };
  return sel.start <= iso
    ? { start: sel.start, end: iso }
    : { start: iso, end: sel.start };
}

/** What the hint line says to do next. */
export type Step = "start" | "end" | "apply";

export function stepOf(sel: Selection): Step {
  if (sel.start === null) return "start";
  return sel.end === null ? "end" : "apply";
}

/**
 * What Terapkan applies: a pending start is one day, a range of one day is one
 * day too. Null while nothing is picked.
 */
export function selectionToDraft(
  sel: Selection
): { operator: "on" | "between"; value: string } | null {
  if (sel.start === null) return null;
  if (sel.end === null || sel.end === sel.start)
    return { operator: "on", value: sel.start };
  return { operator: "between", value: `${sel.start},${sel.end}` };
}

/** The selection an applied `on` or `between` value stands for. */
export function selectionOf(operator: string, value: string): Selection {
  if (operator === "on" && value) return { start: value, end: value };
  if (operator === "between") {
    const [start, end] = value.split(",");
    if (start && end) return { start, end };
  }
  return NO_SELECTION;
}

/** The preset a value highlights: its operator when the caller offers it. */
export const activePreset = (
  operator: string,
  presets: readonly string[]
): string | null => (presets.includes(operator) ? operator : null);

export type DayMark = {
  start: boolean;
  end: boolean;
  /** Strictly between the ends of a range. */
  inside: boolean;
};

export function dayMark(sel: Selection, iso: string): DayMark {
  const { start, end } = sel;
  return {
    start: iso === start,
    end: end !== null && iso === end,
    inside: start !== null && end !== null && iso > start && iso < end,
  };
}

/** `iso` one day on, for arrow-key movement. */
export function addDays(iso: string, n: number): string {
  return toIso(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)) + n
  );
}
