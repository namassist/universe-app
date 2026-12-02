/**
 * The device and display-content registers' Table Toolbar filters: which
 * fields each list offers, and how each field reads a row.
 *
 * Printers, running texts, sounds, the timeline, fingerprint machines and the
 * two display lists each load their whole register and filter it here, in the
 * browser; none of them exports. Every enum column the table shows is a field
 * of its own, and the search covers the text columns as the table labels
 * them, each on its own (`columnSearch`).
 *
 * Rows are typed by the columns read, not by the query rows, so a test can
 * build them by hand. Pure, so `register-filters.test.ts` covers it.
 */

import {
  DISPLAY_LAYOUTS,
  RUNTEXT_COLORS,
  RUNTEXT_KINDS,
  SHIFT_KINDS,
  TIMELINE_ACTIONS,
  type DeviceKind,
  type DisplayLayout,
} from "@universe/contracts";

import {
  READINESS_OPTIONS,
  readinessTags,
  type BoothHealth,
} from "@/lib/booth-health";
import {
  runTextKindLabel,
  shiftKindLabel,
  timelineActionText,
} from "@/lib/i18n/contract-labels";
import type { Dict } from "@/lib/i18n/id";
import {
  columnSearch,
  type FilterField,
  type MultiField,
  type RowAccess,
} from "@/lib/table-filter";

/* ------------------------------------------------------- shared fields */

/**
 * The search: berisi or tidak berisi; over several columns, never "adalah".
 * Shared with the other whole-list menus (`um-filters.ts`,
 * `integration-filters.ts`).
 */
export function searchField(t: Dict, placeholder: string): FilterField {
  return {
    key: "q",
    label: t.ttSearchField,
    type: "text",
    ops: ["contains", "ncontains"],
    placeholder,
  };
}

export function statusField(t: Dict): MultiField {
  return {
    key: "status",
    label: t.thStatus,
    type: "multi",
    options: [
      { value: "on", label: t.stAktif },
      { value: "off", label: t.stNonaktif },
    ],
  };
}

type Switchable = { active: boolean };
export const statusOf = (row: Switchable) => (row.active ? "on" : "off");

/* ------------------------------------------------------------ printers */

type PrinterLike = Switchable & { name: string; ip: string };

export const printerFields = (t: Dict): FilterField[] => [
  searchField(t, t.mdSearchPh),
  statusField(t),
];

export const printerAccess: RowAccess<PrinterLike> = {
  q: columnSearch((r) => [r.name, r.ip]),
  status: statusOf,
};

/* -------------------------------------------------------- running texts */

type RunTextLike = Switchable & { text: string; kind: string; color: string };

export const runTextFields = (t: Dict): FilterField[] => [
  searchField(t, t.mdSearchPh),
  {
    key: "kind",
    label: t.rtKind,
    type: "multi",
    options: RUNTEXT_KINDS.map((k) => ({
      value: k,
      label: runTextKindLabel(t, k),
    })),
  },
  {
    key: "color",
    label: t.rtColor,
    type: "multi",
    /* The colour's name is the label the table prints beside its swatch. */
    options: RUNTEXT_COLORS.map((c) => ({ value: c, label: c })),
  },
  statusField(t),
];

/* The kind and colour are fields of their own, so the search is the text. */
export const runTextAccess: RowAccess<RunTextLike> = {
  q: columnSearch((r) => [r.text]),
  kind: (r) => r.kind,
  color: (r) => r.color,
  status: statusOf,
};

/* --------------------------------------------------------------- sounds */

type SoundLike = Switchable & { name: string };

export const soundFields = (t: Dict): FilterField[] => [
  searchField(t, t.mdSearchPh),
  statusField(t),
];

export const soundAccess: RowAccess<SoundLike> = {
  q: columnSearch((r) => [r.name]),
  status: statusOf,
};

/* ------------------------------------------------------------- timeline */

type TimelineLike = Switchable & {
  name: string;
  at: string;
  action: (typeof TIMELINE_ACTIONS)[number];
  shift: (typeof SHIFT_KINDS)[number] | null;
};

export const timelineFields = (t: Dict): FilterField[] => [
  searchField(t, t.mdSearchPh),
  {
    key: "action",
    label: t.tlAction,
    type: "multi",
    options: TIMELINE_ACTIONS.map((a) => ({
      value: a,
      label: timelineActionText(t, a),
    })),
  },
  {
    key: "shift",
    label: t.tlShift,
    type: "multi",
    /* A stage with no shift (the table's "—") reads as kosong. */
    nullable: true,
    options: SHIFT_KINDS.map((s) => ({
      value: s,
      label: shiftKindLabel(t, s),
    })),
  },
  statusField(t),
];

/* The action is searched as labelled: a code like `finger-in` is not on screen. */
export const timelineAccess = (t: Dict): RowAccess<TimelineLike> => ({
  q: columnSearch((r) => [r.name, r.at, timelineActionText(t, r.action)]),
  action: (r) => r.action,
  shift: (r) => r.shift,
  status: statusOf,
});

/* -------------------------------------------------- fingerprint machines */

type FingerprintLike = Switchable & {
  name: string;
  ip: string;
  health: BoothHealth;
  printer: { ip: string } | null;
};

/**
 * Readiness is the Kesiapan column's verdict (`lib/booth-health.ts`), so a
 * filtered list never disagrees with the column or the wall. "Bermasalah"
 * covers the four details listed under their heading; an inactive machine is
 * not probed and carries none of them.
 */
export const fingerprintFields = (t: Dict): FilterField[] => [
  searchField(t, t.mdSearchPh),
  {
    key: "readiness",
    label: t.mfReadiness,
    type: "multi",
    options: READINESS_OPTIONS.map((o) => ({
      value: o.value,
      label: t[o.label],
      ...(o.detail ? { group: t.mfProblemDetail } : {}),
    })),
  },
  statusField(t),
];

export const fingerprintAccess: RowAccess<FingerprintLike> = {
  q: columnSearch((r) => [r.name, r.ip, r.printer?.ip]),
  readiness: readinessTags,
  status: statusOf,
};

/* ------------------------------------------------------------- displays */

type DisplayLike = Switchable & {
  id: string;
  name: string;
  online: boolean;
  layout: DisplayLayout;
  unitCodes: readonly string[];
  fleetIds: readonly string[];
};

const LAYOUT_LABEL: Record<DisplayLayout, keyof Dict> = {
  slideshow: "dspLayoutSlideShort",
  "monitor-2": "dspLayoutMon2Short",
  "monitor-4": "dspLayoutMon4Short",
};

/** Only the fleet list shows the layout (its Tipe column). */
export const displayFields = (t: Dict, kind: DeviceKind): FilterField[] => [
  searchField(t, t.dspSearchPh),
  {
    key: "conn",
    label: t.dspConn,
    type: "multi",
    options: [
      { value: "online", label: t.cmOnline },
      { value: "offline", label: t.cmOffline },
    ],
  },
  ...(kind === "fleet"
    ? [
        {
          key: "layout",
          label: t.dspLayoutCol,
          type: "multi" as const,
          options: DISPLAY_LAYOUTS.map((l) => ({
            value: l,
            label: t[LAYOUT_LABEL[l]],
          })),
        },
      ]
    : []),
  statusField(t),
];

/**
 * The search covers the name, the id under it, and the fleets or units the
 * Tipe column lists, so "Cari display / fleet…" finds a wall by what it shows.
 */
export const displayAccess = (
  fleetCode: (fleetId: string) => string | undefined
): RowAccess<DisplayLike> => ({
  q: columnSearch((r) => [
    r.name,
    r.id,
    ...r.unitCodes,
    ...r.fleetIds.map(fleetCode),
  ]),
  conn: (r) => (r.online ? "online" : "offline"),
  layout: (r) => r.layout,
  status: statusOf,
});
