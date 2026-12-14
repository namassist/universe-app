import {
  BUILT_IN_FLEET_DEVICE_IDS,
  type CardLayout,
  type DisplayLayout,
  type DisplaySubject,
  type RunTextColor,
  type SlideGrid,
} from "@universe/contracts";

import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  safeReturnPath,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";
import { WALL_LIST_PATH, type WallScreenKind } from "@/lib/walls-url-state";
import {
  splitUnitPicks,
  unitWallName,
  type UnitOption,
} from "@/components/menus/display-unit-picks";

/**
 * The wall form's decision logic (ADR-0015, amended 2026-12-12), kept pure so
 * the component only wires it up: which fields exist and in what order, what
 * is missing, where an API refusal belongs, the bodies that are sent and
 * whether anything is unsaved. The two menus share it, parameterised by kind.
 */

/** Matches the column default; a new screen starts where the old ones sit. */
export const DEFAULT_ROTATE = 30;
/** The API's own bounds, kept here so the field refuses before the request. */
export const MIN_ROTATE = 3;
export const MAX_ROTATE = 600;

/**
 * The fields the form can mark, in on-screen order. The formations can only be
 * marked by the API (a formation disbanded meanwhile): an empty pick is valid.
 */
export const FIELD_ORDER = [
  "id",
  "unitIds",
  "fleetIds",
  "rotateSeconds",
  "name",
] as const;

export type FieldKey = (typeof FIELD_ORDER)[number];

/** A wall's own ticker line. Same shape the API exchanges. */
export type WallRunText = { text: string; color: RunTextColor };

/** Everything the form holds. `rotate` is the dwell's box as typed. */
export type WallFormValues = {
  id: string;
  name: string;
  subject: DisplaySubject;
  layout: DisplayLayout;
  cardLayout: CardLayout;
  slideGrid: SlideGrid;
  fleetIds: string[];
  unitIds: string[];
  rotate: string;
  runTexts: WallRunText[];
  sound: boolean;
  active: boolean;
};

/**
 * What the rules need to know besides the values: the menu, whether the wall
 * is saved and built in, and what the pickers offer (to name an unnamed wall
 * and to tell a stale unit pick from a live one).
 */
export type WallContext = {
  kind: WallScreenKind;
  /** A built-in wall: fixed in everything but its dwell, card and grid. */
  locked: boolean;
  /** The wall is saved already: its ID is fixed. */
  editing?: boolean;
  fleets: readonly { id: string; leaderCode: string }[];
  /** Absent while the options have not loaded: nothing is stale yet. */
  unitOptions: readonly UnitOption[] | undefined;
};

/** The blank form: a slideshow of every formation, off the speaker, active. */
export const emptyWallForm = (nextId: string): WallFormValues => ({
  id: nextId,
  name: "",
  subject: "fleet",
  layout: "slideshow",
  cardLayout: "overlay",
  slideGrid: "6x2",
  fleetIds: [],
  unitIds: [],
  rotate: String(DEFAULT_ROTATE),
  runTexts: [],
  sound: false,
  active: true,
});

/** The wall's fields the edit form opens on. */
export type WallRecord = {
  id: string;
  name: string;
  subject: DisplaySubject;
  layout: DisplayLayout;
  cardLayout: CardLayout;
  slideGrid: SlideGrid;
  fleetIds: string[];
  unitIds: string[];
  rotateSeconds: number;
  runTexts: WallRunText[];
  sound: boolean;
  active: boolean;
};

/** The edit form, opened on a saved wall: its picks and texts as stored. */
export const formFromWall = (wall: WallRecord): WallFormValues => ({
  id: wall.id,
  name: wall.name,
  subject: wall.subject,
  layout: wall.layout,
  cardLayout: wall.cardLayout,
  slideGrid: wall.slideGrid,
  fleetIds: [...wall.fleetIds],
  unitIds: [...wall.unitIds],
  rotate: String(wall.rotateSeconds),
  runTexts: wall.runTexts.map((r) => ({ ...r })),
  sound: wall.sound,
  active: wall.active,
});

/** Whether the ID is a built-in wall's, which the form locks. */
export const isBuiltInWall = (id: string) =>
  BUILT_IN_FLEET_DEVICE_IDS.includes(id);

/**
 * Switching what a fleet wall is about starts the other mode's picks over, as
 * the API does: a unit wall is always a slideshow, a formation wall never
 * fills a third row.
 */
export const switchSubject = (
  values: WallFormValues,
  subject: DisplaySubject
): WallFormValues =>
  subject === "unit"
    ? { ...values, subject, fleetIds: [], layout: "slideshow" }
    : { ...values, subject, unitIds: [], slideGrid: "6x2" };

/** What is wrong with one field: a marker, or the API's own words. */
export type FieldError = "required" | "taken" | "range" | { message: string };

export type FieldErrors = Partial<Record<FieldKey, FieldError>>;

const isUnitWall = (values: WallFormValues, ctx: WallContext) =>
  ctx.kind === "fleet" && values.subject === "unit";

/** The unit picks Fleet Setting still offers, in screen order. */
const liveUnits = (values: WallFormValues, ctx: WallContext) =>
  splitUnitPicks(values.unitIds, ctx.unitOptions as UnitOption[] | undefined)
    .live;

/** The dwell as the API takes it: a whole number of seconds, 3 to 600. */
const rotateSeconds = (rotate: string): number | null => {
  const n = Number(rotate);
  return rotate.trim() !== "" &&
    Number.isInteger(n) &&
    n >= MIN_ROTATE &&
    n <= MAX_ROTATE
    ? n
    : null;
};

/**
 * The name the wall is saved under: the typed one, else a Display Fleet wall
 * is named for what it shows ("Fleet X", "Fleet X +2", "Unit DT-01 +1").
 * Empty when there is nothing to name it after.
 */
export function wallName(values: WallFormValues, ctx: WallContext): string {
  const typed = values.name.trim();
  if (typed || ctx.kind !== "fleet") return typed;
  if (isUnitWall(values, ctx))
    return (
      unitWallName(
        liveUnits(values, ctx),
        new Map((ctx.unitOptions ?? []).map((u) => [u.id, u.code]))
      ) ?? ""
    );
  const first = values.fleetIds[0]
    ? ctx.fleets.find((f) => f.id === values.fleetIds[0])?.leaderCode
    : undefined;
  if (!first) return "";
  return values.fleetIds.length === 1
    ? `Fleet ${first}`
    : `Fleet ${first} +${values.fleetIds.length - 1}`;
}

/**
 * What is missing, per field. A new wall needs its ID; a unit wall needs a
 * unit Fleet Setting still offers; the dwell is 3 to 600 seconds; the name is
 * required unless a Display Fleet wall can be named for its picks. A built-in
 * wall's name is fixed, so it is never asked.
 */
export function validateWall(
  values: WallFormValues,
  ctx: WallContext
): FieldErrors {
  const errors: FieldErrors = {};
  if (!ctx.editing && !values.id.trim()) errors.id = "required";
  if (!ctx.locked && isUnitWall(values, ctx) && !liveUnits(values, ctx).length)
    errors.unitIds = "required";
  if (rotateSeconds(values.rotate) === null) errors.rotateSeconds = "range";
  // A unit wall with no unit has nothing to be named after: the missing unit is
  // the error to fix first, not the name.
  if (!ctx.locked && !errors.unitIds && !wallName(values, ctx))
    errors.name = "required";
  return errors;
}

/** What the wall form declares for the shared form rules. */
const WALL_FORM: FormDeclaration<FieldKey> = {
  order: FIELD_ORDER,
  // The API names its body fields as the form does.
  apiFields: Object.fromEntries(FIELD_ORDER.map((key) => [key, key])) as Record<
    string,
    FieldKey
  >,
  conflicts: { device_exists: "id" },
  refusals: {
    reserved_id: "id",
    units_required: "unitIds",
    unit_not_in_fleet_setting: "unitIds",
    fleet_not_found: "fleetIds",
  },
};

export type { FormError };

/** Sorts an API refusal into the form's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  return apiFieldErrorsFor(WALL_FORM, error);
}

/** The first field with an error, in on-screen order. */
export function firstInvalidField(
  errors: FieldErrors,
  focusable: (key: FieldKey) => boolean = () => true
): FieldKey | null {
  return firstInvalidFieldIn(FIELD_ORDER, errors, focusable);
}

/**
 * The fields both requests carry. Only what the wall is about is sent as picks
 * (the API refuses formations on a unit wall and units on a formation wall),
 * and a stale unit pick is dropped here, as the form says it will be.
 */
function settings(values: WallFormValues, ctx: WallContext) {
  const unitWall = isUnitWall(values, ctx);
  return {
    name: wallName(values, ctx),
    active: values.active,
    rotateSeconds: rotateSeconds(values.rotate) ?? DEFAULT_ROTATE,
    layout: ctx.kind === "fleet" && !unitWall ? values.layout : "slideshow",
    cardLayout: ctx.kind === "fleet" ? values.cardLayout : "overlay",
    /* Three rows on the built-in walls and unit walls only; a formation wall
       coming back from a unit wall returns to two. */
    slideGrid:
      ctx.kind === "fleet" && !ctx.locked && !unitWall
        ? "6x2"
        : values.slideGrid,
    sound: values.sound,
    // Saved with the wall, in one transaction: an empty list is how a screen
    // is handed back to the master texts.
    runTexts: values.runTexts.filter((r) => r.text.trim().length > 0),
  };
}

/** The picks of what a fleet wall is about. */
function picks(values: WallFormValues, ctx: WallContext) {
  return isUnitWall(values, ctx)
    ? { subject: "unit" as const, unitIds: liveUnits(values, ctx) }
    : { subject: "fleet" as const, fleetIds: values.fleetIds };
}

/** The create request's body. */
export function createWallBody(values: WallFormValues, ctx: WallContext) {
  return {
    id: values.id.trim(),
    kind: ctx.kind,
    ...settings(values, ctx),
    ...(ctx.kind === "fleet" ? picks(values, ctx) : { fleetIds: [] }),
  };
}

/**
 * The edit request's body. A built-in wall and an attendance wall send no
 * subject: a built-in one is not asked, and an attendance wall has none.
 */
export function editWallBody(values: WallFormValues, ctx: WallContext) {
  return {
    ...settings(values, ctx),
    ...(ctx.kind === "fleet" && !ctx.locked
      ? picks(values, ctx)
      : { fleetIds: ctx.locked ? values.fleetIds : [] }),
  };
}

/** Whether anything differs from what the form opened on. */
export function wallFormChanged(
  initial: WallFormValues,
  values: WallFormValues
): boolean {
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  return (Object.keys(initial) as (keyof WallFormValues)[]).some(
    (key) => !same(initial[key], values[key])
  );
}

/** The list address a save or Cancel may return to, or the bare list. */
export const safeReturnTo = (kind: WallScreenKind, raw: unknown) =>
  safeReturnPath(WALL_LIST_PATH[kind], raw);

/** The add page's address, carrying the list view the admin is leaving. */
export const addWallHref = (kind: WallScreenKind, listUrl: string) =>
  `${WALL_LIST_PATH[kind]}/new?returnTo=${encodeURIComponent(listUrl)}`;

/** The edit page's address, carrying the list view the admin is leaving. */
export const editWallHref = (
  kind: WallScreenKind,
  id: string,
  listUrl: string
) =>
  `${WALL_LIST_PATH[kind]}/${encodeURIComponent(id)}/edit?returnTo=${encodeURIComponent(listUrl)}`;
