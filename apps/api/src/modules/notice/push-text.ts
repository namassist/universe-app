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
  RosterChange,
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

/**
 * Where the plan's last word is: the ticket, which only the FTW and finger
 * gates give (owner, 2026-12-05). Said on every notice about the PLAN.
 */
const TICKET =
  "Hasil akhirnya lihat di tiket unit, setelah kamu lolos FTW dan finger in.";

/** What a closed failure reason says to the person who cannot see the log. */
const FAILURE_TEXT: Record<AllocationFailure, string> = {
  "no-shift":
    "Ada tahap di Timeline yang belum diberi shift. Cek menu Timeline.",
  "no-finger-deadline":
    "Batas finger in belum diatur di Timeline. Cek menu Timeline.",
  "no-ftw-deadline":
    "Batas upload FTW belum diatur di Timeline. Cek menu Timeline.",
  unexpected: "Terjadi kesalahan sistem. Hubungi admin.",
};

/** "Hari ini" or "Besok" for a date that close to `now`, else null. */
function dayWord(date: string, now: Date): "Hari ini" | "Besok" | null {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (date === localDate(now)) return "Hari ini";
  if (date === localDate(tomorrow)) return "Besok";
  return null;
}

function seatAssigned(
  row: Extract<PushTextRow, { kind: "seat-assigned" }>,
  now: Date
): PushText {
  const parts = [`Shift ${shiftWord(row.shift)} ${dayMonth(row.date)}`];
  if (row.params.area) parts.push(`Area ${row.params.area}`);
  if (row.params.bus) parts.push(`Bus ${row.params.bus}`);
  const day = dayWord(row.date, now);
  const placed = `ditempatkan pada unit ${row.params.unit ?? ""}`;
  return {
    title: day ? `${day} kamu ${placed}` : `Kamu ${placed}`,
    body: parts.join(" · "),
  };
}

function planChanged(
  row: Extract<PushTextRow, { kind: "plan-changed" }>
): PushText {
  const assigned = row.params.assigned ?? [];
  const released = row.params.released ?? [];
  const body = `Rencana pegangan unit diubah oleh admin. ${TICKET}`;
  if (assigned.length)
    return {
      title: `Kamu sekarang jadi pegangan unit ${assigned.join(", ")}`,
      body,
    };
  return {
    title: `Kamu bukan lagi pegangan unit ${released.join(", ")}`,
    body,
  };
}

function planReminder(
  row: Extract<PushTextRow, { kind: "plan-reminder" }>,
  now: Date
): PushText {
  const shift = `shift ${shiftWord(row.shift)}`;
  const day = dayWord(row.date, now);
  const when = day
    ? `${day} ${shift}`
    : `Shift ${shiftWord(row.shift)} ${dayMonth(row.date)}`;
  const plan =
    row.params.role === "holder" && row.params.unit
      ? `jadi pegangan unit ${row.params.unit}`
      : "jadi SPARE";
  return {
    title: `${when}, kamu direncanakan ${plan}`,
    body: `Masih rencana, belum final. ${TICKET}`,
  };
}

/** One day of a roster change: "6 Des: D jadi OFF", "7 Des: jadi N". */
function rosterDay(change: RosterChange): string {
  const day = `${dayMonth(change.date)}:`;
  if (!change.to)
    return change.from ? `${day} ${change.from} dihapus` : `${day} dihapus`;
  return change.from
    ? `${day} ${change.from} jadi ${change.to}`
    : `${day} jadi ${change.to}`;
}

function rosterChanged(
  row: Extract<PushTextRow, { kind: "roster-changed" }>
): PushText {
  const changes = row.params.changes ?? [];
  const shown = changes.slice(0, MAX_ROSTER_DAYS).map(rosterDay);
  const rest = changes.length - shown.length;
  if (rest > 0) shown.push(`+${rest} hari lagi`);
  return { title: "Roster kamu berubah", body: shown.join(" · ") };
}

function boardBuilt(
  row: Extract<PushTextRow, { kind: "board-built" }>
): PushText {
  const { crewed, units } = row.params;
  const uncrewed = row.params.uncrewed ?? [];
  const codes = uncrewed.slice(0, MAX_UNCREWED).join(", ");
  const more = uncrewed.length > MAX_UNCREWED ? ", …" : "";
  return {
    title: `Final validasi shift ${shiftWord(row.shift)} dibuat: ${crewed}/${units} unit terisi`,
    body: uncrewed.length
      ? `${uncrewed.length} kosong: ${codes}${more}`
      : "Semua unit terisi.",
  };
}

/**
 * The finished sentence for one notice. `now` is when it is sent, which is
 * what "hari ini" and "besok" are relative to.
 */
export function pushText(row: PushTextRow, now = new Date()): PushText {
  switch (row.kind) {
    case "seat-assigned":
      return seatAssigned(row, now);
    case "seat-removed":
      return {
        title: "Penempatan unit kamu berubah",
        body: `Kamu tidak lagi ditempatkan di unit ${row.params.unit ?? ""} untuk shift ${shiftWord(row.shift)} ${dayMonth(row.date)}. Buka aplikasi untuk melihat detailnya.`,
      };
    case "plan-changed":
      return planChanged(row);
    case "plan-reminder":
      return planReminder(row, now);
    case "simper-expiring":
      return {
        title:
          row.params.days === 1
            ? "SIMPER kamu habis besok"
            : `SIMPER kamu habis ${row.params.days} hari lagi`,
        body: `Berlaku sampai ${dayMonthYear(row.params.expires)}. Segera urus perpanjangannya.`,
      };
    case "roster-changed":
      return rosterChanged(row);
    case "finger-open":
      return {
        title: `Finger in shift ${shiftWord(row.shift)} sudah dibuka`,
        body: `Silakan finger in di booth. Shift ${shiftWord(row.shift)}, ${dayMonth(row.date)}.`,
      };
    case "photo-approved":
      return {
        title: "Foto profil kamu disetujui",
        body: "Foto barumu sudah dipakai di profil dan kartu ID.",
      };
    case "photo-rejected": {
      const reason = row.params.reason?.trim();
      return {
        title: "Foto profil kamu ditolak",
        body: `${reason ? `${reason}.` : "Foto belum sesuai SOP."} Unggah foto baru dari menu Profil.`,
      };
    }
    case "board-built":
      return boardBuilt(row);
    case "board-failed":
      return {
        title: row.shift
          ? `Final validasi shift ${shiftWord(row.shift)} gagal dibuat`
          : "Final validasi gagal dibuat",
        body: FAILURE_TEXT[row.params.reason] ?? FAILURE_TEXT.unexpected,
      };
  }
}
