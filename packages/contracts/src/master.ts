/**
 * Vocabularies the master catalogues, the display content, and the allocation
 * schedule are built from.
 *
 * These live here rather than in the web app because three consumers have to
 * agree on them and none of the three may be the source: the Postgres enum is
 * generated from `TIMELINE_ACTIONS`, the API's TypeBox schemas validate against
 * the same lists, and the client renders their labels. A value added in one
 * place and missed in another is exactly the drift a shared contract exists to
 * prevent.
 */

/**
 * Employment status, and only employment (design D7).
 *
 * "Cuti" is deliberately not here, and never will be: leave is a fact about a
 * *date*, owned by the roster, and a column with no date cannot answer "on
 * leave until when". Keeping it here would leave two sources of truth for the
 * same question, one of which can never win.
 *
 * `standby` is on the payroll but not to be given a unit (owner, 2026-09-03) —
 * for a spell of light duty, a lapsed permit, an investigation. It is a third
 * *employment* state rather than a date, which is what keeps it on this list
 * and keeps leave off it.
 *
 * Only `aktif` reaches allocation. Every gate spells that out positively
 * (`status = 'aktif'`) rather than excluding `nonaktif`, so a status added
 * here is excluded from allocation by default — which is the safe direction
 * for this particular list to fail in.
 */
export const EMPLOYEE_STATUSES = ["aktif", "standby", "nonaktif"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export function isEmployeeStatus(value: string): value is EmployeeStatus {
  return (EMPLOYEE_STATUSES as readonly string[]).includes(value);
}

/**
 * The only domain an employee's email may have (owner, 2026-11-27).
 *
 * The register holds company addresses, nothing private: an employee's email
 * is what an admin copies into that person's account, and an account's email
 * is a login. The account's own email is not held to it — a Superadmin may
 * sign in with any address — only the register is.
 */
export const EMPLOYEE_EMAIL_DOMAIN = "ungguldinamika.co.id";

/**
 * Whether `value` (already trimmed) is a company address: one `@`, a local
 * part of word characters, dots, plus or hyphens, and exactly
 * `EMPLOYEE_EMAIL_DOMAIN` after it, in any case. A subdomain does not pass.
 */
export function isEmployeeEmail(value: string): boolean {
  const at = value.lastIndexOf("@");
  if (at <= 0 || value.indexOf("@") !== at) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1).toLowerCase();
  return (
    domain === EMPLOYEE_EMAIL_DOMAIN &&
    /^[A-Za-z0-9._+-]+$/.test(local) &&
    !local.startsWith(".") &&
    !local.endsWith(".") &&
    !local.includes("..")
  );
}

/**
 * MCU outcome and blood type (design D6).
 *
 * Enums rather than catalogues: neither is something an admin adds without a
 * deploy, and nothing points at either with a foreign key. That is the whole
 * line between a catalogue and an enum here.
 */
export const MCU_RESULTS = [
  "Fit",
  "Fit dengan catatan",
  "Unfit sementara",
] as const;
export type McuResult = (typeof MCU_RESULTS)[number];

export function isMcuResult(value: string): value is McuResult {
  return (MCU_RESULTS as readonly string[]).includes(value);
}

export const BLOOD_TYPES = ["A", "B", "AB", "O"] as const;
export type BloodType = (typeof BLOOD_TYPES)[number];

export function isBloodType(value: string): value is BloodType {
  return (BLOOD_TYPES as readonly string[]).includes(value);
}

/**
 * What a timeline stage *does* when its time arrives.
 *
 * `ftw-ingest` and `finger-ingest` pull the day's readiness data from the
 * external sources into the local snapshots; `roster-ingest` mirrors the
 * schedule itself from unggul_att, which owns it. `spare-validate` names work the
 * allocation engine will perform; until it exists it dispatches to a logged
 * no-op. The values are the contract — labels below are presentation and may
 * be reworded freely.
 *
 * `shift-start` exists because the yard walls have to know which shift they
 * are showing (it also arms tap collection until `bus-depart`), and that question was answered by
 * `ftw-ingest` for want of a stage that meant it — which tied the moment the
 * screens turn over to the moment the FTW pull begins, two decisions with no
 * reason to move together. Naming it separately lets a wall change over at
 * 16:00 while the pull stays where the upload deadline needs it.
 *
 * `finger-second` fires no hook. It is the muster's fourth gate on the site's
 * own flowchart — the tap a spare makes *after* the board exists, to collect
 * the unit it gave them. Printing is driven by the tap, not the stage: a
 * spare's slip is held until this stage's time (`ticket-issue.ts` reads it),
 * so moving the stage moves when spares are printed for.
 *
 * `plan-notice` tells everybody rostered to its shift what the PLAN says for
 * the **next start** of that shift after the moment it fires (owner,
 * 2026-12-04: 19:00 the evening before, both shifts). It is the one stage
 * that is about a shift on another day; see `nextShiftStart` in the API.
 */
export const TIMELINE_ACTIONS = [
  "shift-start",
  "ftw-deadline",
  "ftw-ingest",
  "finger-in",
  "finger-ingest",
  "roster-ingest",
  "spare-validate",
  "finger-second",
  "bus-depart",
  "plan-notice",
  "other",
] as const;
export type TimelineAction = (typeof TIMELINE_ACTIONS)[number];

/** Indonesian labels, keyed by the value dispatch actually matches on. */
export const TIMELINE_ACTION_LABELS: Record<TimelineAction, string> = {
  "shift-start": "Awal shift (pergantian layar)",
  "ftw-deadline": "Batas upload FTW",
  "ftw-ingest": "Ambil data FTW",
  "finger-in": "Batas finger in",
  "finger-ingest": "Ambil data finger",
  "roster-ingest": "Ambil roster unggul_att",
  "spare-validate": "Validasi spare ke unit",
  "finger-second": "Finger in kedua (ambil tiket unit)",
  "bus-depart": "Bus berangkat",
  "plan-notice": "Kirim rencana unit ke HP",
  other: "Lainnya",
};

export const timelineActionLabel = (value: TimelineAction): string =>
  TIMELINE_ACTION_LABELS[value] ?? value;

/**
 * When a stage's sound plays, in minutes from the stage's own time (owner,
 * 2026-10-10): negative is before, positive after, 0 on the minute. Five
 * either way — a warning further out is not about this stage any more, and
 * a sound later than that announces something everyone has already done.
 * The default is the two minutes before that every stage played at before
 * the offset could be chosen.
 */
export const SOUND_OFFSET_MIN = -5;
export const SOUND_OFFSET_MAX = 5;
export const DEFAULT_SOUND_OFFSET = -2;

/** "2 menit sebelum", "Tepat di jam stage", "3 menit setelah". */
export function soundOffsetLabel(minutes: number): string {
  if (minutes === 0) return "Tepat di jam stage";
  return minutes < 0 ? `${-minutes} menit sebelum` : `${minutes} menit setelah`;
}

/** Type guard for an action arriving from the wire. */
export function isTimelineAction(value: string): value is TimelineAction {
  return (TIMELINE_ACTIONS as readonly string[]).includes(value);
}

/**
 * The ticker's colour vocabulary. Named rather than hex-valued on the wire so a
 * palette change is a token change here, not a rewrite of every stored row.
 */
export const RUNTEXT_COLORS = ["Cyan", "Oranye", "Putih", "Merah"] as const;
export type RunTextColor = (typeof RUNTEXT_COLORS)[number];

/** The one place a running-text colour name resolves to a value. */
export const COLOR_VAL: Record<RunTextColor, string> = {
  Cyan: "#00D4FF",
  Oranye: "#E99B2A",
  Putih: "#FFFFFF",
  Merah: "#FC3C3B",
};

/** Type guard for a colour arriving from the wire. */
export function isRunTextColor(value: string): value is RunTextColor {
  return (RUNTEXT_COLORS as readonly string[]).includes(value);
}

/**
 * What a running text *is*, which decides where it is allowed to appear.
 *
 * The ticker used to be one flat list, and the wall was its only audience. Now
 * the muster ticket carries the same words, and a slip has two named sections
 * an operator reads in a hurry — the hazardous places, and the safety message.
 * Sorting that out on the paper means the list has to know which line is which.
 *
 * `general` is the ticker's own: announcements that belong on a wall and have
 * no business lengthening a roll of till paper.
 */
export const RUNTEXT_KINDS = ["hazard", "safety", "general"] as const;
export type RunTextKind = (typeof RUNTEXT_KINDS)[number];

/** Indonesian, as the admin screen and the ticket both spell them. */
export const RUNTEXT_KIND_LABELS: Record<RunTextKind, string> = {
  hazard: "Lokasi berbahaya",
  safety: "Pesan safety",
  general: "Umum",
};

/** Type guard for a kind arriving from the wire. */
export function isRunTextKind(value: string): value is RunTextKind {
  return (RUNTEXT_KINDS as readonly string[]).includes(value);
}

/**
 * The silhouette a unit is drawn with on the phone (owner, 2026-11-30).
 *
 * Set per unit *type* by an admin (`unit_types.kind`, Master → Jenis Unit), so
 * which type is which kind needs no deploy. The vocabulary itself is a
 * contract: each value is a picture the app ships, so a new one needs an app
 * release, and an app is told to expect values added later. `other` is the
 * default, and what a type nobody has classified reads as.
 */
export const UNIT_KINDS = [
  "rear-dump-truck",
  "dump-truck",
  "excavator",
  "dozer",
  "grader",
  "manhaul",
  "water-truck",
  "other",
] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];

/** Indonesian, as the Jenis Unit form and table spell them. */
export const UNIT_KIND_LABELS: Record<UnitKind, string> = {
  "rear-dump-truck": "Rear dump truck",
  "dump-truck": "Dump truck",
  excavator: "Excavator",
  dozer: "Dozer",
  grader: "Grader",
  manhaul: "Manhaul",
  "water-truck": "Water truck",
  other: "Lainnya",
};

/** Type guard for a kind arriving from the wire. */
export function isUnitKind(value: string): value is UnitKind {
  return (UNIT_KINDS as readonly string[]).includes(value);
}

/**
 * A kind from what somebody typed or picked — the slug or the label, in any
 * case — or null for anything else. The import uses it so a misspelling is a
 * row error and never a quiet `other`.
 */
export function parseUnitKind(value: string): UnitKind | null {
  const text = value.trim().toLowerCase();
  return (
    UNIT_KINDS.find(
      (kind) => kind === text || UNIT_KIND_LABELS[kind].toLowerCase() === text
    ) ?? null
  );
}

/** Days before expiry at which a SIMPER counts as Expiring SIMPER (see GLOSSARY). */
export const EXPIRING_SIMPER_DAYS = 60;
