/**
 * The words on the phone's lock screen (docs/prd.md, Mobile app →
 * Notifications on the phone).
 *
 * Composed here, at send time, because an operating system's notification
 * needs a finished sentence; the app's own list words each row from its kind
 * and params, as the web does. Indonesian, as the app is.
 *
 * Params come back out of a `jsonb` column, so every reading below tolerates
 * a field missing: an older row, or a kind whose params grew, must still make
 * a sentence rather than print "undefined".
 */

import type {
  AllocationFailure,
  PersonNotificationKind,
  PersonNotificationParams,
  ShiftKind,
} from "@universe/contracts";

export type PushTextRow = {
  [K in PersonNotificationKind]: {
    kind: K;
    date: string;
    shift: ShiftKind | null;
    params: PersonNotificationParams[K];
  };
}[PersonNotificationKind];

export type PushText = { title: string; body: string };

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
];

/** A roster change this long is cut short, with a count of the rest. */
const MAX_ROSTER_DAYS = 3;
/** As many empty units as a lock screen shows before "…". */
const MAX_UNCREWED = 5;

const shiftWord = (shift: ShiftKind | null) =>
  shift === "night" ? "malam" : "siang";
const dayMonth = (date: string) =>
  `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const dayMonthYear = (date: string) => `${dayMonth(date)} ${date.slice(0, 4)}`;

/** Local `YYYY-MM-DD` of a moment, as the scheduler reads dates. */
const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** What a closed failure reason says to the person who cannot see the log. */
const FAILURE_TEXT: Record<AllocationFailure, string> = {
  "no-shift": "Tahap timeline tanpa shift. Periksa menu Timeline.",
  "no-finger-deadline":
    "Timeline tanpa batas finger-in. Periksa menu Timeline.",
  "no-ftw-deadline": "Timeline tanpa batas upload FTW. Periksa menu Timeline.",
  unexpected: "Kesalahan tak terduga. Hubungi admin sistem.",
};

function seatAssigned(
  row: Extract<PushTextRow, { kind: "seat-assigned" }>
): PushText {
  const parts = [`Shift ${shiftWord(row.shift)} ${dayMonth(row.date)}`];
  if (row.params.area) parts.push(`Area ${row.params.area}`);
  if (row.params.bus) parts.push(`Bus ${row.params.bus}`);
  return {
    title: `Unit kamu: ${row.params.unit ?? ""}`,
    body: parts.join(" · "),
  };
}

function planChanged(
  row: Extract<PushTextRow, { kind: "plan-changed" }>
): PushText {
  const assigned = row.params.assigned ?? [];
  const released = row.params.released ?? [];
  const body =
    "Rencana unit (PLAN) berubah. Unit per shift tetap ditentukan saat papan dibuat.";
  if (assigned.length)
    return {
      title: `Pegangan unit kamu sekarang ${assigned.join(", ")}`,
      body,
    };
  return {
    title: `Kamu tidak lagi memegang ${released.join(", ")}`,
    body,
  };
}

function planReminder(
  row: Extract<PushTextRow, { kind: "plan-reminder" }>,
  now: Date
): PushText {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const shift = shiftWord(row.shift);
  const when =
    row.date === localDate(now)
      ? `Hari ini shift ${shift}`
      : row.date === localDate(tomorrow)
        ? `Besok shift ${shift}`
        : `Shift ${shift} ${dayMonth(row.date)}`;
  const plan =
    row.params.role === "holder" && row.params.unit
      ? `rencana unit ${row.params.unit}`
      : "rencana SPARE";
  return {
    title: `${when}: ${plan}`,
    body: "Masih rencana, belum final. Unit ditentukan saat papan dibuat.",
  };
}

function rosterChanged(
  row: Extract<PushTextRow, { kind: "roster-changed" }>
): PushText {
  const changes = row.params.changes ?? [];
  const shown = changes
    .slice(0, MAX_ROSTER_DAYS)
    .map(
      (c) => `${dayMonth(c.date)}${c.from ? ` ${c.from}` : ""} → ${c.to ?? "–"}`
    );
  const rest = changes.length - shown.length;
  if (rest > 0) shown.push(`+${rest} hari lagi`);
  return { title: "Roster kamu diubah", body: shown.join(" · ") };
}

function boardBuilt(
  row: Extract<PushTextRow, { kind: "board-built" }>
): PushText {
  const { crewed, units } = row.params;
  const uncrewed = row.params.uncrewed ?? [];
  const codes = uncrewed.slice(0, MAX_UNCREWED).join(", ");
  const more = uncrewed.length > MAX_UNCREWED ? ", …" : "";
  return {
    title: `Papan shift ${shiftWord(row.shift)} dibuat: ${crewed}/${units} unit terisi`,
    body: uncrewed.length
      ? `${uncrewed.length} kosong: ${codes}${more}`
      : "Semua unit terisi.",
  };
}

/**
 * The finished sentence for one notice. `now` is when it is sent, which is
 * what "besok" in a plan reminder is relative to.
 */
export function pushText(row: PushTextRow, now = new Date()): PushText {
  switch (row.kind) {
    case "seat-assigned":
      return seatAssigned(row);
    case "seat-removed":
      return {
        title: "Penempatan berubah",
        body: `Kamu tidak lagi di ${row.params.unit ?? ""} untuk shift ${shiftWord(row.shift)} ${dayMonth(row.date)}. Buka aplikasi untuk detail.`,
      };
    case "plan-changed":
      return planChanged(row);
    case "plan-reminder":
      return planReminder(row, now);
    case "simper-expiring":
      return {
        title: `SIMPER kamu habis ${row.params.days} hari lagi`,
        body: `Berlaku sampai ${dayMonthYear(row.params.expires)}. Segera perpanjang.`,
      };
    case "roster-changed":
      return rosterChanged(row);
    case "finger-open":
      return {
        title: `Finger pertama shift ${shiftWord(row.shift)} sudah dibuka`,
        body: `Shift ${shiftWord(row.shift)} ${dayMonth(row.date)}. Silakan finger in di booth.`,
      };
    case "board-built":
      return boardBuilt(row);
    case "board-failed":
      return {
        title: `Papan shift ${shiftWord(row.shift)} GAGAL dibuat`,
        body: FAILURE_TEXT[row.params.reason] ?? FAILURE_TEXT.unexpected,
      };
  }
}
