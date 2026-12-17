/**
 * TypeBox schemas shared across routes.
 *
 * These live in `apps/api`, never in `@universe/contracts`: they are runtime
 * values, and shipping them to the browser would drag Elysia into the bundle.
 * Web and mobile get their types from Eden and the OpenAPI spec instead.
 *
 * `t.UnionEnum` keeps a literal union intact where `t.Union(XS.map(t.Literal))`
 * would widen the tuple and infer every downstream value as `never`. It also
 * injects the *first* enum value when an optional field is absent, so it is
 * never used for anything a caller could use to pick its own privileges.
 */

import { BOOTH_HEALTH } from "../modules/fingerprint/model";
import { NOT_ALLOCATED_REASONS } from "../modules/allocation/model";
import { t } from "elysia";
import { pageFields, pageOf } from "./page";
import {
  ACCESS_MODES,
  ACCOUNT_IMPORT_FIELDS,
  ATTENDANCE_SHIFT_CODES,
  ATTENDANCE_STATUSES,
  BLOOD_TYPES,
  CARD_LAYOUTS,
  DEVICE_KINDS,
  DISPLAY_LAYOUTS,
  DISPLAY_SUBJECTS,
  EMPLOYEE_STATUSES,
  MASTER_KINDS,
  MCU_RESULTS,
  MENU_SLUGS,
  ROSTER_CODE_KINDS,
  ROSTER_CODES,
  ROSTER_DOCUMENT_STATUSES,
  ROSTER_REVISION_STATUSES,
  SHIFT_KINDS,
  SLIDE_GRIDS,
  RUNTEXT_COLORS,
  RUNTEXT_KINDS,
  SCOPES,
  NOTIFICATION_KINDS,
  NOTIFICATION_TONES,
  PLAN_HISTORY_ACTIONS,
  PLAN_HISTORY_SOURCES,
  TIMELINE_ACTIONS,
  UNIT_KINDS,
  UNIT_STATUSES,
  type MenuSlug,
} from "@universe/contracts";

export const AccessModeSchema = t.UnionEnum(ACCESS_MODES);
export const ScopeSchema = t.UnionEnum(SCOPES);
export const MenuSlugSchema = t.UnionEnum(MENU_SLUGS);
export const DeviceKindSchema = t.UnionEnum(DEVICE_KINDS);
/* A union of literals for the same reason as `CardLayoutSchema` below: as a
   `t.UnionEnum` an omitted `layout` arrived as "slideshow", and a rename
   turned a monitor wall back into a slideshow. */
export const DisplayLayoutSchema = t.Union([
  t.Literal(DISPLAY_LAYOUTS[0]),
  t.Literal(DISPLAY_LAYOUTS[1]),
  t.Literal(DISPLAY_LAYOUTS[2]),
]);
/*
 * A union of literals, not `t.UnionEnum`: the latter fills an omitted optional
 * field with its first member, so a PATCH that only renames a screen would put
 * its cards back on the overlay — and comparing against the stored row cannot
 * tell that injected value from a real one.
 */
export const CardLayoutSchema = t.Union([
  t.Literal(CARD_LAYOUTS[0]),
  t.Literal(CARD_LAYOUTS[1]),
]);
/* Literals again, so a dwell change cannot put a three-row wall back on two. */
export const SlideGridSchema = t.Union([
  t.Literal(SLIDE_GRIDS[0]),
  t.Literal(SLIDE_GRIDS[1]),
]);
/* Literals too: an omitted subject on a rename must not turn a unit wall back
   into a formation wall. */
export const DisplaySubjectSchema = t.Union([
  t.Literal(DISPLAY_SUBJECTS[0]),
  t.Literal(DISPLAY_SUBJECTS[1]),
]);
export const MasterKindSchema = t.UnionEnum(MASTER_KINDS);
export const RunTextColorSchema = t.UnionEnum(RUNTEXT_COLORS);
export const RunTextKindSchema = t.UnionEnum(RUNTEXT_KINDS);
export const TimelineActionSchema = t.UnionEnum(TIMELINE_ACTIONS);
export const ShiftKindSchema = t.UnionEnum(SHIFT_KINDS);
export const EmployeeStatusSchema = t.UnionEnum(EMPLOYEE_STATUSES);
export const McuResultSchema = t.UnionEnum(MCU_RESULTS);
export const BloodTypeSchema = t.UnionEnum(BLOOD_TYPES);
export const RosterCodeSchema = t.UnionEnum(ROSTER_CODES);
export const RosterCodeKindSchema = t.UnionEnum(ROSTER_CODE_KINDS);
export const RosterDocumentStatusSchema = t.UnionEnum(ROSTER_DOCUMENT_STATUSES);
export const RosterRevisionStatusSchema = t.UnionEnum(ROSTER_REVISION_STATUSES);
export const UnitStatusSchema = t.UnionEnum(UNIT_STATUSES);

/* --------------------------------------------------------- optional enums */

/**
 * `t.Optional(t.UnionEnum([...]))` injects the *first* enum value when the
 * field is absent, which silently turns "the caller said nothing" into "the
 * caller said the first option". On a PATCH that is a data-loss bug, and on a
 * privilege field it is worse: an edit to a role's permission matrix alone
 * would reset its scope to `all`.
 *
 * Spelled-out literal unions do not inject, and — unlike `XS.map(t.Literal)`,
 * which widens the tuple and infers every downstream value as `never` — they
 * keep the literal type intact. The assertions below fail the build if either
 * list drifts from the contracts constant it mirrors.
 */
const ScopeUnion = t.Union([
  t.Literal("all"),
  t.Literal("dept"),
  t.Literal("self"),
]);

const DeviceKindUnion = t.Union([
  t.Literal("att"),
  t.Literal("fleet"),
  t.Literal("fitwork"),
  t.Literal("fingerprint"),
]);

const RunTextColorUnion = t.Union([
  t.Literal("Cyan"),
  t.Literal("Oranye"),
  t.Literal("Putih"),
  t.Literal("Merah"),
]);

const RunTextKindUnion = t.Union([
  t.Literal("hazard"),
  t.Literal("safety"),
  t.Literal("general"),
]);

const TimelineActionUnion = t.Union([
  t.Literal("shift-start"),
  t.Literal("ftw-deadline"),
  t.Literal("ftw-ingest"),
  t.Literal("finger-in"),
  t.Literal("finger-ingest"),
  t.Literal("roster-ingest"),
  t.Literal("spare-validate"),
  t.Literal("finger-second"),
  t.Literal("bus-depart"),
  t.Literal("plan-notice"),
  t.Literal("other"),
]);

const NotificationKindUnion = t.Union([
  t.Literal("allocation-generated"),
  t.Literal("allocation-failed"),
  t.Literal("device-log-sizes"),
  t.Literal("printer-test"),
]);

const NotificationToneUnion = t.Union([
  t.Literal("info"),
  t.Literal("success"),
  t.Literal("warning"),
  t.Literal("danger"),
]);

const ShiftKindUnion = t.Union([t.Literal("day"), t.Literal("night")]);

const EmployeeStatusUnion = t.Union([
  t.Literal("aktif"),
  t.Literal("standby"),
  t.Literal("nonaktif"),
]);

const McuResultUnion = t.Union([
  t.Literal("Fit"),
  t.Literal("Fit dengan catatan"),
  t.Literal("Unfit sementara"),
]);

const BloodTypeUnion = t.Union([
  t.Literal("A"),
  t.Literal("B"),
  t.Literal("AB"),
  t.Literal("O"),
]);

const RosterDocumentStatusUnion = t.Union([
  t.Literal("aktif"),
  t.Literal("arsip"),
]);

const RosterRevisionStatusUnion = t.Union([
  t.Literal("pending"),
  t.Literal("approved"),
  t.Literal("rejected"),
]);

/**
 * Twenty-nine literals rather than `t.UnionEnum(ROSTER_CODES)`, for the reason
 * at the top of this block: as an *optional* query filter, `UnionEnum` would
 * inject `"D"` when the caller sent no code at all — silently turning "every
 * code" into "day shift only", which is a filtered answer that looks like a
 * complete one. The assertion below fails the build if the list drifts.
 */
const RosterCodeUnion = t.Union([
  t.Literal("D"),
  t.Literal("N"),
  t.Literal("R"),
  t.Literal("STB"),
  t.Literal("OFF"),
  t.Literal("CR"),
  t.Literal("AL"),
  t.Literal("LWP"),
  t.Literal("LWOP"),
  t.Literal("PH"),
  t.Literal("PHD"),
  t.Literal("S"),
  t.Literal("SICK"),
  t.Literal("A"),
  t.Literal("MCU"),
  t.Literal("MCR"),
  t.Literal("MCUF"),
  t.Literal("ISM"),
  t.Literal("OBC"),
  t.Literal("KRT"),
  t.Literal("TGS"),
  t.Literal("DNS"),
  t.Literal("TRV"),
  t.Literal("TR"),
  t.Literal("TRS"),
  t.Literal("IN"),
  t.Literal("TERM"),
  t.Literal("EOC"),
  t.Literal("RSG"),
]);

type IsExact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;

/* Referenced by nothing on purpose: their only job is to stop compiling if a
   literal list above drifts from the contracts constant it mirrors. */
/* eslint-disable @typescript-eslint/no-unused-vars */
type _ScopeInSync = Assert<
  IsExact<(typeof ScopeUnion)["static"], (typeof SCOPES)[number]>
>;
type _DeviceKindInSync = Assert<
  IsExact<(typeof DeviceKindUnion)["static"], (typeof DEVICE_KINDS)[number]>
>;
type _RunTextColorInSync = Assert<
  IsExact<(typeof RunTextColorUnion)["static"], (typeof RUNTEXT_COLORS)[number]>
>;
type _RunTextKindInSync = Assert<
  IsExact<(typeof RunTextKindUnion)["static"], (typeof RUNTEXT_KINDS)[number]>
>;
type _TimelineActionInSync = Assert<
  IsExact<
    (typeof TimelineActionUnion)["static"],
    (typeof TIMELINE_ACTIONS)[number]
  >
>;
type _NotificationKindInSync = Assert<
  IsExact<
    (typeof NotificationKindUnion)["static"],
    (typeof NOTIFICATION_KINDS)[number]
  >
>;
type _NotificationToneInSync = Assert<
  IsExact<
    (typeof NotificationToneUnion)["static"],
    (typeof NOTIFICATION_TONES)[number]
  >
>;
type _ShiftKindInSync = Assert<
  IsExact<(typeof ShiftKindUnion)["static"], (typeof SHIFT_KINDS)[number]>
>;
type _EmployeeStatusInSync = Assert<
  IsExact<
    (typeof EmployeeStatusUnion)["static"],
    (typeof EMPLOYEE_STATUSES)[number]
  >
>;
type _McuResultInSync = Assert<
  IsExact<(typeof McuResultUnion)["static"], (typeof MCU_RESULTS)[number]>
>;
type _BloodTypeInSync = Assert<
  IsExact<(typeof BloodTypeUnion)["static"], (typeof BLOOD_TYPES)[number]>
>;
type _RosterCodeInSync = Assert<
  IsExact<(typeof RosterCodeUnion)["static"], (typeof ROSTER_CODES)[number]>
>;
type _RosterDocumentStatusInSync = Assert<
  IsExact<
    (typeof RosterDocumentStatusUnion)["static"],
    (typeof ROSTER_DOCUMENT_STATUSES)[number]
  >
>;
type _RosterRevisionStatusInSync = Assert<
  IsExact<
    (typeof RosterRevisionStatusUnion)["static"],
    (typeof ROSTER_REVISION_STATUSES)[number]
  >
>;
/* eslint-enable @typescript-eslint/no-unused-vars */

export const OptionalScopeSchema = t.Optional(ScopeUnion);
export const OptionalDeviceKindSchema = t.Optional(DeviceKindUnion);
/**
 * A device kind a request must name. The spelled-out union, not
 * `DeviceKindSchema`: a required `t.UnionEnum` takes its first value when the
 * field is absent, which would answer a request that forgot `kind` as `att`.
 */
export const RequiredDeviceKindSchema = DeviceKindUnion;
export const OptionalRunTextColorSchema = t.Optional(RunTextColorUnion);
export const OptionalRunTextKindSchema = t.Optional(RunTextKindUnion);
export const OptionalTimelineActionSchema = t.Optional(TimelineActionUnion);
/** Nullable as well as optional: absent leaves the shift, `null` clears it. */
export const OptionalShiftKindSchema = t.Optional(t.Nullable(ShiftKindUnion));
/** A shift in a query string that may be left out — absent stays absent. */
export const OptionalShiftQuerySchema = t.Optional(ShiftKindUnion);
export const OptionalEmployeeStatusSchema = t.Optional(EmployeeStatusUnion);
/** Nullable as well as optional: absent leaves it, `null` clears it. */
export const OptionalMcuResultSchema = t.Optional(t.Nullable(McuResultUnion));
export const OptionalBloodTypeSchema = t.Optional(t.Nullable(BloodTypeUnion));
export const OptionalRosterCodeSchema = t.Optional(RosterCodeUnion);
export const OptionalRosterDocumentStatusSchema = t.Optional(
  RosterDocumentStatusUnion
);
export const OptionalRosterRevisionStatusSchema = t.Optional(
  RosterRevisionStatusUnion
);

export const ErrorSchema = t.Object({
  code: t.String(),
  message: t.String(),
});

/**
 * slug → mode. Absent slug means no access; `none` is never transmitted.
 *
 * Built as a partial object over the known slugs rather than `t.Record`, which
 * widens the key type and leaves every downstream `permissions` inferring as
 * `never`. Spelling out the keys also puts the real slug list in the OpenAPI
 * spec, which is what a mobile client generates from.
 */
export const PermissionsSchema = t.Partial(
  t.Object(
    Object.fromEntries(
      MENU_SLUGS.map((slug) => [slug, AccessModeSchema])
    ) as Record<MenuSlug, typeof AccessModeSchema>
  )
);

/**
 * The same map as a *request* body, keyed loosely on purpose.
 *
 * The response schema above names every slug, which is what the OpenAPI spec
 * needs — but as a body schema it would let Elysia strip an unknown slug before
 * the handler ever sees it, and a request to grant a menu that does not exist
 * would be answered with 201 and an empty grant. Accepting any key here lets
 * the handler reject it with 422 and name the offending slug.
 */
export const PermissionsInputSchema = t.Record(t.String(), AccessModeSchema);

/** One role an account holds; also an entry of the role selection list. */
export const RoleOptionSchema = t.Object({
  id: t.String(),
  name: t.String(),
  scope: ScopeSchema,
});

/**
 * The account shape every endpoint returns. There is deliberately no
 * `passwordHash` member — the schema, not a convention, is what guarantees a
 * hash cannot leave the API.
 */
/**
 * An employee the Users form offers while an admin types a NIK or an email —
 * only what an account copies, nothing else from the register.
 */
export const EmployeeSuggestionSchema = t.Object({
  nik: t.String(),
  name: t.String(),
  email: t.Nullable(t.String()),
  /** An account already holds this NIK or this email. */
  hasAccount: t.Boolean(),
});

export const UserSchema = t.Object({
  id: t.String(),
  email: t.Nullable(t.String()),
  nik: t.Nullable(t.String()),
  name: t.String(),
  roleId: t.String(),
  roleName: t.String(),
  scope: ScopeSchema,
  /** Every role the account holds, the default (`roleId`) first. */
  roles: t.Array(RoleOptionSchema),
  active: t.Boolean(),
  mustChangePassword: t.Boolean(),
  createdAt: t.String(),
  /** When an admin last changed the account; the list orders by it. */
  updatedAt: t.String(),
});

/** A page of the account list, in the employee register's dialect. */
export const UserPageSchema = pageOf(UserSchema);

/**
 * `roleId` / `roleName` / `scope` are the session's *active* role; `roles` is
 * every role the account holds, default first.
 */
export const UserPrincipalSchema = t.Object({
  kind: t.Literal("user"),
  id: t.String(),
  name: t.String(),
  email: t.Nullable(t.String()),
  nik: t.Nullable(t.String()),
  roleId: t.String(),
  roleName: t.String(),
  scope: ScopeSchema,
  roles: t.Array(RoleOptionSchema),
  mustChangePassword: t.Boolean(),
});

export const DevicePrincipalSchema = t.Object({
  kind: t.Literal("device"),
  id: t.String(),
  name: t.String(),
  deviceKind: DeviceKindSchema,
});

export const PrincipalSchema = t.Union([
  UserPrincipalSchema,
  DevicePrincipalSchema,
]);

export const RoleSchema = t.Object({
  id: t.String(),
  slug: t.String(),
  name: t.String(),
  description: t.String(),
  scope: ScopeSchema,
  locked: t.Boolean(),
  userCount: t.Integer(),
  permissions: PermissionsSchema,
  createdAt: t.String(),
});

/** A page of the role list (ADR-0012). */
export const RolePageSchema = pageOf(RoleSchema);

/** One column of the RBAC matrix: a role's scope and what it grants. */
export const RoleMatrixSchema = t.Object({
  id: t.String(),
  name: t.String(),
  scope: ScopeSchema,
  permissions: PermissionsSchema,
});

/* ---------------------------------------------------------- account import */

const ImportChangeSchema = t.Object({
  field: t.UnionEnum(ACCOUNT_IMPORT_FIELDS),
  from: t.Nullable(t.String()),
  to: t.Nullable(t.String()),
});

const ImportPreviewRowSchema = t.Object({
  row: t.Integer(),
  kind: t.Union([t.Literal("new"), t.Literal("updated")]),
  nik: t.String(),
  nama: t.String(),
  email: t.Nullable(t.String()),
  role: t.String(),
  changes: t.Array(ImportChangeSchema),
});

/** Mirrors the roster upload's error row so the results table is identical. */
const ImportErrorSchema = t.Object({
  row: t.String(),
  nik: t.String(),
  emp: t.String(),
  issue: t.String(),
  badgeVariant: t.Union([t.Literal("danger"), t.Literal("warning")]),
  badge: t.String(),
});

export const ImportPreviewSchema = t.Object({
  fileName: t.String(),
  newCount: t.Integer(),
  updatedCount: t.Integer(),
  errorCount: t.Integer(),
  rows: t.Array(ImportPreviewRowSchema),
  errors: t.Array(ImportErrorSchema),
});

export const ImportResultSchema = t.Object({
  created: t.Integer(),
  updated: t.Integer(),
});

/* ----------------------------------------------------------- fleet import */

/**
 * The fleet composition and PLAN pairing imports. Their `errors` are the one
 * shared `ImportErrorSchema` — the results table in the web app is one
 * component, so the wire shape has to be one shape.
 */
const FleetImportChangeSchema = t.Object({
  field: t.Union([
    t.Literal("area"),
    t.Literal("units"),
    t.Literal("transport"),
  ]),
  from: t.Nullable(t.String()),
  to: t.Nullable(t.String()),
});

const FleetImportPreviewRowSchema = t.Object({
  row: t.Integer(),
  kind: t.Union([
    t.Literal("new"),
    t.Literal("updated"),
    t.Literal("unchanged"),
  ]),
  leader: t.String(),
  area: t.String(),
  units: t.Array(t.String()),
  transports: t.Array(t.String()),
  changes: t.Array(FleetImportChangeSchema),
});

/** One crewed unit outside every formation, breakdowns included. */
const FleetImportSupportRowSchema = t.Object({
  row: t.Integer(),
  unit: t.String(),
  area: t.Nullable(t.String()),
  transport: t.Nullable(t.String()),
  breakdown: t.Boolean(),
});

/** One orderable line of the allocation priority screen. */
export const AllocationPrioritySchema = t.Object({
  description: t.String(),
  typeName: t.String(),
  units: t.Integer(),
  simperCodeNames: t.Array(t.String()),
  brandNames: t.Array(t.String()),
  unitCodes: t.Array(t.String()),
  rank: t.Nullable(t.Integer()),
});

/**
 * One notification, as the client renders it.
 *
 * `params` arrives loose on purpose: its shape belongs to `kind`, and pinning
 * every kind's fields in the response schema would make adding a kind a change
 * in four places. The client narrows on `kind` and ignores what it does not
 * recognise — which is also what an older browser does against a newer API.
 */
export const NotificationSchema = t.Object({
  id: t.String(),
  kind: NotificationKindUnion,
  tone: NotificationToneUnion,
  params: t.Record(t.String(), t.Unknown()),
  createdAt: t.String(),
  read: t.Boolean(),
});

/** One tap, as the monitor lists it. */
const TapRowSchema = t.Object({
  nik: t.String(),
  /** Null when the tap belongs to somebody our register does not carry —
   *  which collection drops, so in practice only for a name changed since. */
  name: t.Nullable(t.String()),
  department: t.Nullable(t.String()),
  at: t.String(),
  direction: t.Union([t.Literal("in"), t.Literal("out")]),
  verified: t.Integer(),
  ip: t.String(),
  /** The machine's name, or its address when the machine is no longer
   *  registered — a tap outlives the registry row that explains it. */
  machine: t.String(),
});

export const TapMonitorSchema = t.Object({
  date: t.String(),
  /** Counted over the day, not over the page, so a search does not move them. */
  taps: t.Integer(),
  people: t.Integer(),
  machines: t.Integer(),
  rows: t.Array(TapRowSchema),
});

/**
 * One machine, as the collector last found it.
 *
 * Built from `device_requests`, which until now was written on every call and
 * read by nobody but whoever had a psql prompt open. That asymmetry is the
 * reason this exists: when a machine goes quiet during a muster, the person who
 * needs to know is standing in the yard, not reading a terminal.
 */
const DeviceStatusSchema = t.Object({
  ip: t.String(),
  name: t.String(),
  active: t.Boolean(),
  /** What the machine last said it holds. Null when it has never answered. */
  records: t.Nullable(t.Integer()),
  /** Local time of the last answer of any kind, `HH:MM:SS`. */
  lastSeen: t.Nullable(t.String()),
  /** Why the last attempt failed, verbatim from the log — `EHOSTUNREACH`, say. */
  lastError: t.Nullable(t.String()),
  ok: t.Integer(),
  failed: t.Integer(),
  /** Taps this machine contributed today, after the register filter. */
  taps: t.Integer(),
});

export const DeviceStatusListSchema = t.Object({
  date: t.String(),
  /** Machines that answered at least once today. */
  answering: t.Integer(),
  /** Active machines that did not answer at all. */
  silent: t.Integer(),
  /** When the collector last spoke to anything, `HH:MM:SS`. */
  lastContact: t.Nullable(t.String()),
  rows: t.Array(DeviceStatusSchema),
});

/** One machine being listened to, as the live tab lists it. */
const ActiveListenSchema = t.Object({
  machineId: t.String(),
  ip: t.String(),
  name: t.String(),
  source: t.Union([t.Literal("manual"), t.Literal("schedule")]),
  /** Who pressed start, so a forgotten session has a name against it. */
  startedBy: t.Nullable(t.String()),
  startedAt: t.String(),
  taps: t.Integer(),
});

/** A machine a listen may be started on — only the Universe-only ones. */
const ListenableMachineSchema = t.Object({
  id: t.String(),
  name: t.String(),
  ip: t.String(),
  listening: t.Boolean(),
});

/** One tap as it arrived, newest first. */
const LiveEventSchema = t.Object({
  nik: t.String(),
  name: t.Nullable(t.String()),
  /** The machine's wall clock, `"YYYY-MM-DD HH:MM:SS"`. */
  at: t.String(),
  /** When we received it — the gap against `at` is the latency. */
  receivedAt: t.String(),
  machine: t.String(),
});

/** One issued ticket, as the ticket tab lists it. */
const TicketRowSchema = t.Object({
  id: t.String(),
  /** The day of the muster the slip belongs to, `YYYY-MM-DD`: a list can span days. */
  date: t.String(),
  nik: t.String(),
  name: t.Nullable(t.String()),
  department: t.Nullable(t.String()),
  shift: ShiftKindSchema,
  /** Null on a slip printed before the line existed. */
  role: t.Nullable(t.UnionEnum(["standing", "spare"] as const)),
  /** `printed`, `failed`, or `dry` — rendered but never sent. */
  status: t.Union([
    t.Literal("printed"),
    t.Literal("failed"),
    t.Literal("dry"),
  ]),
  /** The arrival the slip states, `"YYYY-MM-DD HH:MM:SS"`. */
  at: t.String(),
  /** Null on a proof-of-attendance slip, which is most spares most mornings. */
  unit: t.Nullable(t.String()),
  machine: t.String(),
  printer: t.Nullable(t.String()),
  attempts: t.Integer(),
  lastError: t.Nullable(t.String()),
  /** The whole slip as text, so a failure can be read without a printer. */
  preview: t.String(),
  issuedAt: t.String(),
});

/**
 * One page of the ticket list (ADR-0012). `printed`, `failed` and `dry` count
 * the whole filtered set, not this page, and not a cut of it.
 */
export const TicketListSchema = t.Object({
  rows: t.Array(TicketRowSchema),
  ...pageFields(),
  printed: t.Integer(),
  failed: t.Integer(),
  dry: t.Integer(),
  /** Whether tickets are actually sent to printers on this deployment. */
  printing: t.Boolean(),
});

export const LiveLogSchema = t.Object({
  sessions: t.Array(ActiveListenSchema),
  machines: t.Array(ListenableMachineSchema),
  rows: t.Array(LiveEventSchema),
});

export const ActiveListenOneSchema = ActiveListenSchema;

/** One unit the file parks because the digger it hauls for is broken. */
const FleetImportStandbyRowSchema = t.Object({
  row: t.Integer(),
  unit: t.String(),
  fleet: t.String(),
});

const FleetImportSpareRowSchema = t.Object({
  row: t.Integer(),
  transport: t.String(),
  area: t.String(),
});

export const FleetImportPreviewSchema = t.Object({
  fileName: t.String(),
  newCount: t.Integer(),
  updatedCount: t.Integer(),
  unchangedCount: t.Integer(),
  supportCount: t.Integer(),
  breakdownCount: t.Integer(),
  standbyCount: t.Integer(),
  errorCount: t.Integer(),
  rows: t.Array(FleetImportPreviewRowSchema),
  support: t.Array(FleetImportSupportRowSchema),
  /** Units this file sets standby, with the broken digger behind each. */
  standby: t.Array(FleetImportStandbyRowSchema),
  /** The spare pool's buses and where they wait. */
  spare: t.Array(FleetImportSpareRowSchema),
  /** Leader codes of formations this file would disband. */
  disband: t.Array(t.String()),
  /** Codes of units this file drops out of today's operation. */
  released: t.Array(t.String()),
  errors: t.Array(ImportErrorSchema),
});

/** The fleet import reports more than two numbers; the shared one cannot. */
export const FleetImportResultSchema = t.Object({
  created: t.Integer(),
  updated: t.Integer(),
  disbanded: t.Integer(),
  support: t.Integer(),
  standby: t.Integer(),
  spare: t.Integer(),
  released: t.Integer(),
});

const PlanResetEntrySchema = t.Object({
  unit: t.String(),
  nik: t.String(),
  name: t.String(),
});

const PlanImportPreviewRowSchema = t.Object({
  row: t.Integer(),
  kind: t.Union([t.Literal("new"), t.Literal("moved"), t.Literal("unchanged")]),
  unit: t.String(),
  nik: t.String(),
  name: t.String(),
  fromUnit: t.Nullable(t.String()),
});

export const PlanImportPreviewSchema = t.Object({
  fileName: t.String(),
  newCount: t.Integer(),
  movedCount: t.Integer(),
  unchangedCount: t.Integer(),
  removedCount: t.Integer(),
  errorCount: t.Integer(),
  rows: t.Array(PlanImportPreviewRowSchema),
  removed: t.Array(PlanResetEntrySchema),
  errors: t.Array(ImportErrorSchema),
});

export const PlanImportResultSchema = t.Object({
  pairs: t.Integer(),
  created: t.Integer(),
  moved: t.Integer(),
  removed: t.Integer(),
});

export const PlanDefaultInfoSchema = t.Object({
  fileName: t.String(),
  actorName: t.Nullable(t.String()),
  createdAt: t.String(),
  pairs: t.Integer(),
});

const PlanResetSkippedSchema = t.Object({
  unit: t.String(),
  nik: t.String(),
  name: t.String(),
  reason: t.String(),
});

export const PlanResetPreviewSchema = t.Object({
  release: t.Array(PlanResetEntrySchema),
  assign: t.Array(PlanResetEntrySchema),
  skipped: t.Array(PlanResetSkippedSchema),
  unchanged: t.Integer(),
  defaultInfo: PlanDefaultInfoSchema,
});

export const PlanResetResultSchema = t.Object({
  released: t.Integer(),
  assigned: t.Integer(),
  skipped: t.Array(PlanResetSkippedSchema),
});

/** One line of a unit's PLAN history — newest first on read. */
export const PlanHistoryRowSchema = t.Object({
  id: t.String(),
  action: t.UnionEnum(PLAN_HISTORY_ACTIONS),
  source: t.UnionEnum(PLAN_HISTORY_SOURCES),
  nik: t.String(),
  name: t.String(),
  /** Null for the pairings that predate the history. */
  actorName: t.Nullable(t.String()),
  createdAt: t.String(),
});

/* ----------------------------------------------------- master data import */

/**
 * The same two-step preview/commit shape, generalised over the catalogues and
 * the unit registry. `errors` is literally `ImportErrorSchema` — the results
 * table in the web app is one component, so the wire shape has to be one shape.
 */
const MasterImportChangeSchema = t.Object({
  field: t.String(),
  from: t.Nullable(t.String()),
  to: t.Nullable(t.String()),
});

const MasterImportPreviewRowSchema = t.Object({
  row: t.Integer(),
  kind: t.Union([
    t.Literal("new"),
    t.Literal("updated"),
    t.Literal("unchanged"),
  ]),
  key: t.String(),
  label: t.String(),
  /** Every non-empty cell of the row, in column order, joined by " - ". */
  data: t.String(),
  changes: t.Array(MasterImportChangeSchema),
});

/**
 * A catalogue record the unit import would create to satisfy a reference.
 * Always empty for a catalogue import, which references nothing.
 */
const PendingMasterSchema = t.Object({
  kind: MasterKindSchema,
  name: t.String(),
  rows: t.Integer(),
  /** An existing entry this looks like a misspelling of. Never blocks. */
  similarTo: t.Optional(t.String()),
});

export const MasterImportPreviewSchema = t.Object({
  fileName: t.String(),
  newCount: t.Integer(),
  updatedCount: t.Integer(),
  unchangedCount: t.Integer(),
  /** Blocking only — warnings are counted by `warnings.length`. */
  errorCount: t.Integer(),
  rows: t.Array(MasterImportPreviewRowSchema),
  errors: t.Array(ImportErrorSchema),
  warnings: t.Array(ImportErrorSchema),
  newMasters: t.Array(PendingMasterSchema),
});

export const MasterImportResultSchema = t.Object({
  created: t.Integer(),
  updated: t.Integer(),
  mastersCreated: t.Integer(),
});

/* ------------------------------------------------------- master catalogues */

/**
 * Three shapes, declared separately rather than as one row type with optional
 * members (design D1/D3).
 *
 * One generic handler serves all nine catalogues, but the OpenAPI document is
 * what a future mobile client generates from — and a schema saying "there may
 * or may not be a `type` field" tells that author nothing about which
 * catalogues have one. Naming the fields per shape is the whole reason the
 * polymorphic `a`/`b`/`c` table was rejected.
 */
export const MasterNameSchema = t.Object({
  id: t.String(),
  name: t.String(),
  active: t.Boolean(),
  createdAt: t.String(),
});

/** Unit classes, SIMPER permit types, SIMPER qualification codes, departments. */
export const MasterDescribedSchema = t.Object({
  id: t.String(),
  name: t.String(),
  description: t.String(),
  active: t.Boolean(),
  createdAt: t.String(),
});

/** A company: described, plus the short code the site refers to it by. */
export const MasterCompanySchema = t.Object({
  id: t.String(),
  name: t.String(),
  code: t.String(),
  description: t.String(),
  active: t.Boolean(),
  createdAt: t.String(),
});

/** How the phone draws a unit: `unit_types.kind`. Values may be added later. */
export const UnitKindSchema = t.UnionEnum(UNIT_KINDS);

/** A unit type, which also says how the phone draws its units. */
export const MasterUnitTypeSchema = t.Object({
  id: t.String(),
  name: t.String(),
  unitKind: t.UnionEnum(UNIT_KINDS),
  active: t.Boolean(),
  createdAt: t.String(),
});

/** A department, which belongs to exactly one company. */
export const MasterDepartmentSchema = t.Object({
  id: t.String(),
  name: t.String(),
  companyId: t.String(),
  description: t.String(),
  active: t.Boolean(),
  createdAt: t.String(),
});

/** A position, which belongs to exactly one department. */
export const MasterPositionSchema = t.Object({
  id: t.String(),
  name: t.String(),
  departmentId: t.String(),
  description: t.String(),
  /** Whether someone in this position is allocated a unit. */
  fleetAllocation: t.Boolean(),
  active: t.Boolean(),
  createdAt: t.String(),
});

/**
 * Order is load-bearing: a union is checked variant by variant, and a described
 * row also satisfies the name-only shape (extra members are allowed). Most
 * specific first, or a described row validates as a bare name and its
 * `description` is normalised away before it reaches the client.
 *
 * The three owned shapes lead for the same reason — a department row also
 * satisfies `MasterDescribedSchema`, and matching that first would strip the
 * `companyId` the screen groups by before the client ever saw it.
 */
export const MasterRecordSchema = t.Union([
  MasterUnitTypeSchema,
  MasterCompanySchema,
  MasterDepartmentSchema,
  MasterPositionSchema,
  MasterDescribedSchema,
  MasterNameSchema,
]);

/**
 * The rows of a paged list carry the parent's name, so a screen needs no
 * second catalogue to label them (ADR-0012): a department its company's name, a
 * position its department's name and its company's code.
 */
const MasterDepartmentRowSchema = t.Object({
  ...MasterDepartmentSchema.properties,
  companyName: t.String(),
});
const MasterPositionRowSchema = t.Object({
  ...MasterPositionSchema.properties,
  departmentName: t.String(),
  companyCode: t.String(),
});

export const MasterListRecordSchema = t.Union([
  MasterUnitTypeSchema,
  MasterCompanySchema,
  MasterDepartmentRowSchema,
  MasterPositionRowSchema,
  MasterDescribedSchema,
  MasterNameSchema,
]);

/** A page of a catalogue, in the register's dialect. */
export const MasterPageSchema = pageOf(MasterListRecordSchema);

/**
 * One choice in a selection list (ADR-0012): what a picker needs and nothing
 * else. The parent's id is present for the two catalogues that hang off one.
 */
export const MasterOptionSchema = t.Object({
  id: t.String(),
  name: t.String(),
  companyId: t.Optional(t.String()),
  departmentId: t.Optional(t.String()),
  /** SIMPER only: the picker labels an entry `NAME — description`. */
  description: t.Optional(t.String()),
});

/**
 * The outcome of deleting a hand-picked selection.
 *
 * `blocked` carries the name and the referencing count rather than just an id,
 * because the caller's list may already have moved on and "3 could not be
 * deleted" is not something an operator can act on. `deleted + blocked.length`
 * always equals the number of distinct ids asked for.
 */
export const MasterBulkDeleteResultSchema = t.Object({
  deleted: t.Integer(),
  blocked: t.Array(
    t.Object({
      id: t.String(),
      name: t.String(),
      references: t.Integer(),
    })
  ),
});

/* ------------------------------------------------------------ unit registry */

/**
 * A unit, with each catalogue reference carried as both its key and its name.
 *
 * The key is the truth and the name is a join result, but shipping only keys
 * would mean a thirteen-column table costing seven requests to render — and
 * shipping only names would undo D2 at the API boundary, since the client
 * would then have nothing to send back but a string. Both, and the list renders
 * in one round trip while every write still speaks in keys.
 */
export const UnitSchema = t.Object({
  id: t.String(),
  code: t.String(),
  classId: t.String(),
  className: t.String(),
  typeId: t.String(),
  typeName: t.String(),
  modelId: t.String(),
  modelName: t.String(),
  brandId: t.String(),
  brandName: t.String(),
  /** Absent is a real state: a wheel excavator needs no qualification code. */
  simperCodeId: t.Nullable(t.String()),
  simperCodeName: t.Nullable(t.String()),
  /** Absent means no department owns it — a company-wide asset. */
  departmentId: t.Nullable(t.String()),
  departmentName: t.Nullable(t.String()),
  serial: t.String(),
  engineBrand: t.String(),
  description: t.String(),
  ftw: t.Boolean(),
  active: t.Boolean(),
  standby: t.Boolean(),
  breakdown: t.Boolean(),
  createdAt: t.String(),
});

/** A page of the unit register, in the employee register's dialect. */
export const UnitPageSchema = pageOf(UnitSchema);

/** The unit selection list: what Fleet Setting's pickers read, nothing more. */
export const UnitOptionSchema = t.Object({
  id: t.String(),
  code: t.String(),
  typeName: t.String(),
  modelName: t.String(),
  brandName: t.String(),
});

/**
 * The outcome of deleting a hand-picked selection of units.
 *
 * Keyed by `code` rather than id, because that is what the unit API addresses a
 * unit by everywhere else and what the operator ticked in the list. `reason`
 * rather than a count: a unit has at most one bus schedule, so "1" would say
 * less than naming what is holding it.
 */
export const UnitBulkDeleteResultSchema = t.Object({
  deleted: t.Integer(),
  blocked: t.Array(t.Object({ code: t.String(), reason: t.String() })),
});

export const BusScheduleSchema = t.Object({
  id: t.String(),
  unitId: t.String(),
  unitCode: t.String(),
  /** "HH:MM" — the schedule is specified to the minute, and read as one. */
  departAt: t.String(),
  active: t.Boolean(),
  createdAt: t.String(),
});

/* --------------------------------------------------------------- unit status */

/**
 * A unit as the status screen reads it. `location` is the owning fleet's work
 * area — null for a unit no fleet holds — and `updatedAt` is the latest
 * status change, null for a unit whose status was never touched.
 */
export const UnitStatusRowSchema = t.Object({
  id: t.String(),
  code: t.String(),
  modelName: t.String(),
  brandName: t.String(),
  className: t.String(),
  typeName: t.String(),
  unitKind: UnitKindSchema,
  status: UnitStatusSchema,
  location: t.Nullable(t.String()),
  updatedAt: t.Nullable(t.String()),
});

/**
 * A page of the web's unit status list. The three counts cover everything the
 * search and filters matched, not this page; `readAt` is when the server read
 * the data.
 */
export const UnitStatusPageSchema = t.Object({
  rows: t.Array(UnitStatusRowSchema),
  ...pageFields(),
  ready: t.Integer(),
  breakdown: t.Integer(),
  standby: t.Integer(),
  readAt: t.String(),
});

export const UnitStatusHistorySchema = t.Object({
  id: t.String(),
  status: UnitStatusSchema,
  reason: t.String(),
  /** Who made the change; null on a change older than #204. */
  actorName: t.Nullable(t.String()),
  createdAt: t.String(),
});

/* -------------------------------------------------------------------- fleets */

/**
 * A fleet, with every unit reference carried as both key and code — the
 * `UnitSchema` bargain. The screen names a fleet by its digger, filters its
 * member picker by what other fleets already hold, and labels the location by
 * name, so the ids alone would put a join on the client.
 */
/** A unit in a formation, with the vehicle that brings its crew. */
export const FleetMemberSchema = t.Object({
  id: t.String(),
  code: t.String(),
  transportUnitId: t.Nullable(t.String()),
  transportCode: t.Nullable(t.String()),
});

export const FleetSchema = t.Object({
  id: t.String(),
  leaderUnitId: t.String(),
  leaderCode: t.String(),
  /** The leader's, which every member is held to on write. */
  workArea: t.String(),
  /** The leader's own ride — it is not a member row, so it is carried here. */
  leaderTransportUnitId: t.Nullable(t.String()),
  leaderTransportCode: t.Nullable(t.String()),
  units: t.Array(FleetMemberSchema),
  active: t.Boolean(),
  createdAt: t.String(),
});

export const FleetPageSchema = pageOf(FleetSchema);

/** A formation as a picker reads it: the selection list (#196). */
export const FleetOptionSchema = t.Object({
  id: t.String(),
  leaderUnitId: t.String(),
  leaderCode: t.String(),
  /** The leader's, which every member is held to on write. */
  workArea: t.String(),
  active: t.Boolean(),
  /** The member units, by code; the leader is not one of them. */
  unitIds: t.Array(t.String()),
});

/**
 * The no-fleet entry: units that take part in allocation without belonging to
 * a formation.
 *
 * Just a list, with no id and no record of its own — it is a fixed part of
 * Fleet Setting rather than a fleet, which is exactly what makes it something
 * nobody can delete.
 */
export const NoFleetSchema = t.Object({
  units: t.Array(
    t.Object({
      id: t.String(),
      code: t.String(),
      /** Whether this unit is crewed anyway — see `units.fleet_support`. */
      fleetSupport: t.Boolean(),
      workArea: t.Nullable(t.String()),
      transportCode: t.Nullable(t.String()),
    })
  ),
});

/**
 * What a bulk fleet delete reports back.
 *
 * A count and nothing else, unlike the master and unit results next to it:
 * nothing can refuse a fleet — both of its referrers cascade — so there is no
 * refused list to carry. `deleted` is the number of distinct ids asked for,
 * including any that were already gone.
 */
export const FleetBulkDeleteResultSchema = t.Object({
  deleted: t.Integer(),
});

/** How many units a support write touched. */
export const FleetSupportResultSchema = t.Object({
  changed: t.Integer(),
});

/* ------------------------------------------------------------------ employees */

/** A qualification code an employee holds — key and name, like every reference. */
export const EmployeeSkillSchema = t.Object({
  id: t.String(),
  name: t.String(),
});

/**
 * An employee, with each catalogue reference carried as both its key and its
 * name — the same bargain `UnitSchema` strikes, and for the same reason: a
 * list of two hundred people renders in one round trip while every write still
 * speaks in keys.
 *
 * The nullable members are all real states rather than unfinished records: an
 * employee may live off site (`mess`), operate nothing (`simperType`), have no
 * photo, or simply not have had a date recorded. Dates are ISO `YYYY-MM-DD`
 * strings, which is what Postgres `date` reads back as and what an `<input
 * type="date">` writes.
 */
export const EmployeeSchema = t.Object({
  id: t.String(),
  nik: t.String(),
  name: t.String(),
  /** A company address, lowercased; null when none is on record. */
  email: t.Nullable(t.String()),
  companyId: t.String(),
  companyName: t.String(),
  positionId: t.String(),
  positionName: t.String(),
  departmentId: t.String(),
  departmentName: t.String(),
  /** Absent means the employee lives off site. */
  messId: t.Nullable(t.String()),
  messName: t.Nullable(t.String()),
  /** Absent means no permit at all — someone who operates no unit. */
  simperTypeId: t.Nullable(t.String()),
  simperTypeName: t.Nullable(t.String()),
  joinDate: t.Nullable(t.String()),
  license: t.String(),
  simperNo: t.String(),
  simperExp: t.Nullable(t.String()),
  mcu: t.Nullable(McuResultSchema),
  mcuExp: t.Nullable(t.String()),
  blood: t.Nullable(BloodTypeSchema),
  medical: t.String(),
  block: t.String(),
  room: t.String(),
  phone: t.String(),
  emergency: t.String(),
  /** The generated storage name, not the one the client uploaded. Null if none. */
  photoFileName: t.Nullable(t.String()),
  status: EmployeeStatusSchema,
  /** `standby` set by today's induction hold rather than by an admin. */
  inductionHold: t.Boolean(),
  /** What this person may operate. Empty for anyone who operates nothing. */
  skills: t.Array(EmployeeSkillSchema),
  createdAt: t.String(),
});

/**
 * One row of the register's table, and nothing else.
 *
 * Slimmer than `EmployeeSchema` on purpose: the list ships a page of these on
 * every move, so it carries what the table renders (the SIMPER number and
 * expiry are the badge's tooltip) and none of the personal, medical or
 * accommodation fields. Of the skills it carries the code names only. The detail read keeps the full shape.
 */
export const EmployeeListRowSchema = t.Object({
  id: t.String(),
  nik: t.String(),
  name: t.String(),
  departmentName: t.String(),
  positionName: t.String(),
  simperTypeName: t.Nullable(t.String()),
  simperNo: t.String(),
  simperExp: t.Nullable(t.String()),
  /** The person's SIMPER code names, alphabetical; empty when they hold none. */
  simperCodes: t.Array(t.String()),
  status: EmployeeStatusSchema,
  /** `standby` set by today's induction hold rather than by an admin. */
  inductionHold: t.Boolean(),
  /** Only to bust the photo URL's cache; null when there is no photo. */
  photoFileName: t.Nullable(t.String()),
});

/** A page of the register, in the roster grid's dialect. */
export const EmployeePageSchema = pageOf(EmployeeListRowSchema);

/**
 * The shape a reference failure takes.
 *
 * Names the field, following `modules/fleet/units.ts`: a form with five catalogue dropdowns
 * cannot act on "a reference did not resolve".
 */
export const ValidationIssuesSchema = t.Object({
  code: t.String(),
  message: t.String(),
  issues: t.Array(t.Object({ field: t.String(), message: t.String() })),
});

/**
 * A 422 that may or may not name fields: the schema's refusals do (`issues`),
 * a route's own refusals (`device_locked`, `reserved_id`) carry only a code.
 */
export const FieldRefusalSchema = t.Object({
  code: t.String(),
  message: t.String(),
  issues: t.Optional(
    t.Array(t.Object({ field: t.String(), message: t.String() }))
  ),
});

/**
 * A route-own 422 that names the one field it is about, or a schema failure,
 * whose `issues` name theirs. `unitId` says whose row, for a field there is one
 * of per unit. `field` is a plain string: `UnionEnum` would fill in its first
 * value when absent.
 */
export const RefusalSchema = t.Object({
  code: t.String(),
  message: t.String(),
  field: t.Optional(t.String()),
  unitId: t.Optional(t.String()),
  issues: t.Optional(
    t.Array(t.Object({ field: t.String(), message: t.String() }))
  ),
});

/* ---------------------------------------------------------- display content */

export const RunTextSchema = t.Object({
  id: t.String(),
  text: t.String(),
  color: RunTextColorSchema,
  kind: RunTextKindSchema,
  active: t.Boolean(),
  createdAt: t.String(),
});

/**
 * A device's own text. No `active` flag on purpose (design D8): *having* rows
 * is what overrides the master list, so a deactivated last row would be
 * indistinguishable from a deleted one and the fallback rule would read two
 * ways at once.
 */
export const DeviceRunTextSchema = t.Object({
  text: t.String(),
  color: RunTextColorSchema,
});

/** What a kiosk actually renders — the fallback already resolved. */
export const DisplayContentSchema = t.Object({
  kind: DeviceKindSchema,
  device: t.Nullable(t.String()),
  servedAt: t.String(),
  runTexts: t.Array(DeviceRunTextSchema),
  /**
   * The next sound to play, or null.
   *
   * An instant rather than "now": the screen polls once a minute, and it
   * schedules against the time left between `servedAt` and `playAt`, so the
   * sound lands on the second whatever the screen's own clock says. Null for
   * a screen with sound switched off, and for a timeline with nothing due.
   */
  cue: t.Nullable(
    t.Object({
      /** Stage and date — a screen plays one cue once. */
      id: t.String(),
      soundId: t.String(),
      /** What the sound announces, for the screen to caption if it wants. */
      stageName: t.String(),
      playAt: t.String(),
    })
  ),
});

export const SoundSchema = t.Object({
  id: t.String(),
  name: t.String(),
  /** The generated storage name, not the one the client uploaded. */
  fileName: t.String(),
  mimeType: t.String(),
  sizeBytes: t.Integer(),
  active: t.Boolean(),
  createdAt: t.String(),
});

/* ------------------------------------------------------ allocation schedule */

export const TimelineStageSchema = t.Object({
  id: t.String(),
  name: t.String(),
  /** "HH:MM" — a time of day, not an instant: a stage recurs every morning. */
  at: t.String(),
  action: TimelineActionSchema,
  /** Which half of the day the stage governs; null means neither. */
  shift: t.Nullable(ShiftKindSchema),
  active: t.Boolean(),
  /** Played around the stage; null for a silent one. */
  soundId: t.Nullable(t.String()),
  /** When it plays, in minutes from `at`: negative before, positive after. */
  soundOffsetMinutes: t.Integer(),
  createdAt: t.String(),
});

/** A stage as the running muster saw it, for the Operations Center. */
export const MusterStageSchema = t.Object({
  id: t.String(),
  name: t.String(),
  action: TimelineActionSchema,
  shift: t.Nullable(ShiftKindSchema),
  at: t.String(),
  /** The muster this stage belongs to — yesterday's for a night under way. */
  date: t.String(),
  /** Its time on that date has arrived. */
  due: t.Boolean(),
  active: t.Boolean(),
  fired: t.Boolean(),
  lastRun: t.Nullable(
    t.Object({ at: t.String(), ok: t.Boolean(), note: t.String() })
  ),
});

/* ------------------------------------------------------ actual allocation */

export const ActualDocumentSchema = t.Object({
  date: t.String(),
  shift: ShiftKindSchema,
  generatedAt: t.String(),
  total: t.Number(),
  viaPlan: t.Number(),
  viaSpare: t.Number(),
  viaManual: t.Number(),
  /** Units with nobody on them — the number the screen exists to show. */
  idle: t.Number(),
});

export const ActualSlotSchema = t.Object({
  unitId: t.String(),
  unitCode: t.String(),
  requiresFtw: t.Boolean(),
  simperCodeName: t.Nullable(t.String()),
  departmentName: t.Nullable(t.String()),
  modelName: t.String(),
  brandName: t.String(),
  /**
   * The board group this unit sat in, or null for a unit the board recorded
   * outside every group.
   *
   * `kind` tells a formation from the support group, which has no leader and
   * no single area — the screen labels that one rather than printing a code it
   * does not have.
   */
  fleet: t.Nullable(
    t.Object({
      id: t.String(),
      kind: t.UnionEnum(["fleet", "support"] as const),
      leaderCode: t.Nullable(t.String()),
      area: t.Nullable(t.String()),
    })
  ),
  employeeId: t.Nullable(t.String()),
  employeeNik: t.Nullable(t.String()),
  employeeName: t.Nullable(t.String()),
  source: t.Nullable(t.UnionEnum(["plan", "spare", "manual"] as const)),
  tappedAt: t.Nullable(t.String()),
});

export const ActualBoardSchema = t.Object({
  date: t.String(),
  shift: ShiftKindSchema,
  generatedAt: t.String(),
  /**
   * The filter's options: the board's formations, then its support group when
   * it has one. `leaderCode` is null on support, which has no leader — the
   * screen labels it from `kind` rather than from a code it does not have.
   */
  fleets: t.Array(
    t.Object({
      id: t.String(),
      kind: t.UnionEnum(["fleet", "support"] as const),
      leaderCode: t.Nullable(t.String()),
    })
  ),
  slots: t.Array(ActualSlotSchema),
});

/**
 * One line of the board's audit table: an operator the roster put on this
 * shift, and what became of them.
 *
 * The row is the *person*, not the slot — "unit plan → unit actual" is a
 * movement, and a movement needs someone to move. Units nobody filled are
 * already visible on the board above.
 */
export const ActualAuditRowSchema = t.Object({
  /** The formation they worked in, or their standing unit's; null on neither. */
  fleetLeaderCode: t.Nullable(t.String()),
  /**
   * They worked a support unit — crewed, in no formation.
   *
   * Its own field rather than a sentinel in `fleetLeaderCode`, because a
   * support group has no leader to be named after and "no formation at all"
   * has to stay a different answer from it.
   */
  fleetSupport: t.Boolean(),
  /** Their standing unit, or null — which the screen shows as SPARE. */
  planUnitCode: t.Nullable(t.String()),
  nik: t.String(),
  name: t.String(),
  /** The SIMPER codes they hold, by name. */
  skills: t.Array(t.String()),
  ftw: t.UnionEnum([
    "pass",
    "fail",
    "late",
    "missing",
    "unreadable",
    "not-required",
  ] as const),
  /** "HH:MM:SS" the FTW was uploaded; null when there is no reading. */
  sentAt: t.Nullable(t.String()),
  finger: t.UnionEnum(["pass", "late", "missing"] as const),
  /** "HH:MM:SS" of the IN tap the roster says belongs to this shift. */
  tappedAt: t.Nullable(t.String()),
  /** The unit this board actually put them on, or null. */
  actualUnitCode: t.Nullable(t.String()),
  /**
   * What the board did about this person, in one word.
   *
   * An *outcome*, not a reason — the columns beside it carry the evidence.
   * `kept` and `substitute` come from the engine's own stored `source` rather
   * than from comparing unit codes, because only the source can tell a spare
   * who happened to land on their own unit from a holder the plan kept.
   */
  decision: t.UnionEnum([
    /** Placed by the plan, on the unit they hold. */
    "kept",
    /** Placed from the spare pool, filling a seat. */
    "substitute",
    /** Placed by a supervisor after the board was generated. */
    "manual",
    /** Not placed, and not ready — FTW or the tap stood in the way. */
    "not-ready",
    /** Ready, and still placed nowhere: no seat they could take. */
    "no-seat",
  ] as const),
});

export const ActualAuditSchema = t.Object({
  date: t.String(),
  shift: ShiftKindSchema,
  rows: t.Array(ActualAuditRowSchema),
});

export const ActualCandidateSchema = t.Object({
  employeeId: t.String(),
  nik: t.String(),
  name: t.String(),
  tappedAt: t.Nullable(t.String()),
  /** "HH:MM:SS" the FTW was uploaded; null when there is no reading. */
  sentAt: t.Nullable(t.String()),
  ftw: t.UnionEnum([
    "pass",
    "fail",
    /** Uploaded after this shift's `ftw-deadline` — refused, but overridable. */
    "late",
    "missing",
    "unreadable",
    "not-required",
  ] as const),
  finger: t.UnionEnum(["pass", "late", "missing"] as const),
  /**
   * The *readiness* verdict only — FTW and the tap. It is not "may take this
   * unit": someone can be ready and still refused by the eligibility rule
   * below, and a consumer reading this alone would place them.
   */
  ready: t.Boolean(),
  /** The eligibility rule's own words, or null when nothing stands in the way. */
  refusal: t.Nullable(t.String()),
  onAnotherUnit: t.Boolean(),
});

/**
 * A shift's gates, "HH:MM" each, or null where the timeline has no active
 * stage: `roster-ingest`, `shift-start`, `finger-ingest`, `ftw-deadline`, `finger-in`,
 * `spare-validate` (`board`), `finger-second`, `bus-depart`. One shape for
 * `/me/shift` and the fleet wall, so the phone reads both alike.
 */
export const ShiftGatesSchema = t.Object({
  rosterIngest: t.Nullable(t.String()),
  shiftStart: t.Nullable(t.String()),
  /** `finger-ingest`: when the first finger opens. */
  fingerIngest: t.Nullable(t.String()),
  ftwDeadline: t.Nullable(t.String()),
  fingerIn: t.Nullable(t.String()),
  board: t.Nullable(t.String()),
  secondFinger: t.Nullable(t.String()),
  busDepart: t.Nullable(t.String()),
});

/* ------------------------------------------------- the fleet wall (kiosk) */

/** One unit on the wall, cut down to what is legible from across a yard. */
export const FleetDisplayUnitSchema = t.Object({
  unitId: t.String(),
  unitCode: t.String(),
  /**
   * The unit's class (`REARDUMP100T`, `BIGDIGGER`), what a supervisor counts
   * empty seats by. Empty on the spare wall, whose cards are people.
   */
  className: t.String(),
  /** The unit's type (`REAR DUMP TRUCK`); empty on the spare wall. */
  typeName: t.String(),
  /**
   * How to draw the unit: its type's kind, set on Master → Jenis Unit. Null on
   * the spare wall, whose cards are people. An app should expect values added
   * later.
   */
  unitKind: t.Nullable(UnitKindSchema),
  modelName: t.String(),
  brandName: t.String(),
  /**
   * The vehicle bringing this unit's crew, or null when none is set.
   *
   * Per unit since 2026-09-04: two units of one formation may legitimately
   * ride different vehicles, so the group header can no longer speak for all
   * of them.
   */
  busCode: t.Nullable(t.String()),
  /**
   * Where this unit was working, as the board recorded it.
   *
   * `unitArea` rather than `area`, because the group above carries one of that
   * name and they are different facts: a formation's is one value its members
   * share, while the support group has none at all and each of its machines
   * is somewhere else. On the card because that is the question the support
   * screen exists to answer — where to walk to.
   */
  unitArea: t.Nullable(t.String()),
  /** Null on an idle unit — the vacancy the wall exists to make obvious. */
  employeeNik: t.Nullable(t.String()),
  employeeName: t.Nullable(t.String()),
  /**
   * The stored file name of that person's photograph, or null when they have
   * none — the wall falls back to their initials.
   *
   * The name rather than a ready URL: the screen builds the URL itself, and
   * the name is what makes that URL change when a photo is replaced, so a wall
   * that has been running for a month does not keep showing a face out of
   * cache. The same bargain `photoUrl()` strikes on the employees screen.
   */
  employeePhotoFile: t.Nullable(t.String()),
  source: t.Nullable(t.UnionEnum(["plan", "spare", "manual"] as const)),
  /**
   * ISO instant of the hand placement that stands, for `source: manual`; null
   * for every other seat and on a provisional line-up. The same instant
   * `/me/shift` calls `seat.placedAt`.
   */
  placedAt: t.Nullable(t.String()),
  tappedAt: t.Nullable(t.String()),
  /**
   * Universe's own sleep category for the filed FTW ("Dapat Bekerja"), never
   * savera's word for it. Null with no filing, or when the wall shows no
   * badges.
   */
  ftwCategory: t.Nullable(t.String()),
  /** Site-local "HH:MM" the FTW was filed at; null as `ftwCategory`. */
  ftwSentAt: t.Nullable(t.String()),
  /**
   * The FTW verdict for this pairing, or null when the timeline could not say
   * where the deadlines are and the wall declines to guess.
   *
   * Six values rather than pass/not-pass, because this screen is read by the
   * person it is about: "belum" sends them to fill the form in, "tidak lolos"
   * must not. `not-required` is its own value so a unit whose `ftw` flag is off
   * carries no FTW badge at all, rather than a reassuring green one that stands
   * for a check nobody made.
   */
  ftw: t.Nullable(
    t.UnionEnum([
      "pass",
      "fail",
      "late",
      "missing",
      "unreadable",
      "not-required",
    ] as const)
  ),
});

/**
 * One formation — the unit the wall rotates through, and the unit its counts
 * are reported in. A screen in one pit is read as being about that pit, so a
 * site-wide number on it would be read as the fleet's and be wrong.
 */
export const FleetDisplayFleetSchema = t.Object({
  id: t.String(),
  /**
   * A formation, or the one group holding the units that belong to none.
   * `support` sorts last and carries no leader and no single area. `spare` is
   * the spare wall's one group: people, not units (2026-09-15). `units` is
   * a unit wall's one group, the units its admin picked (2026-11-05).
   */
  kind: t.UnionEnum(["fleet", "support", "spare", "units"] as const),
  leaderCode: t.Nullable(t.String()),
  area: t.Nullable(t.String()),
  /** Set only when every unit in the group rides the same vehicle. */
  busCode: t.Nullable(t.String()),
  total: t.Integer(),
  crewed: t.Integer(),
  idle: t.Integer(),
  /** Crewed by someone other than the planned holder: spare or manual. */
  substituted: t.Integer(),
  units: t.Array(FleetDisplayUnitSchema),
});

/**
 * What the fleet TV renders: the Actual board of whichever shift is running,
 * grouped into formations.
 *
 * Three states share this one shape rather than three status codes, because a
 * wall must render every one of them and an HTTP error renders as nothing:
 * `date` null means the timeline cannot say which shift is on, `generatedAt`
 * null means that shift's board has not been built yet, and otherwise it is a
 * board.
 */
export const FleetDisplaySchema = t.Object({
  servedAt: t.String(),
  date: t.Nullable(t.String()),
  shift: t.Nullable(ShiftKindSchema),
  generatedAt: t.Nullable(t.String()),
  /**
   * The line-up is the standing plan, not a generated board: shown while a
   * shift's changeover has begun but `spare-validate` has not run. A screen
   * renders it visibly unfinished — nobody has checked FTW or the tap yet.
   */
  provisional: t.Boolean(),
  /**
   * Whether each gate has already closed, at the moment this was served.
   *
   * The badges need it to tell *not yet* from *not at all*. A missing FTW row
   * at 04:10 is somebody who has not got to it; the same missing row at 06:00
   * is somebody who never will, and the screen should not keep saying "Belum"
   * about a person the board has already written off. The verdicts themselves
   * stay free of the clock — see `deadlinePassed` — so this is the one place
   * the time of day enters, and it enters as a fact rather than a judgement.
   *
   * False when the timeline cannot name a gate, which is also when the wall
   * shows no badges at all.
   */
  ftwClosed: t.Boolean(),
  fingerClosed: t.Boolean(),
  /**
   * The running shift's gates, "HH:MM" each — the same seven `/me/shift`
   * sends, so a supervisor with no seat of their own can draw the shift's
   * timeline and word a provisional line-up as "final after 05:26"
   * (`gates.board`, the `spare-validate` stage).
   *
   * A schedule, not a promise — a manual regenerate can build the board
   * sooner, and `provisional` still true past `board` is the alarm that nobody
   * did. All null when no shift is running; one null where the timeline has
   * no active stage for that gate.
   */
  gates: ShiftGatesSchema,
  /** Seconds one formation stays on screen — the screen's own setting. */
  rotateSeconds: t.Integer(),
  /**
   * Whether the wall shows one formation at a time, two, or four. Either
   * way the fleets below arrive in the order the screen shows them, and
   * `rotateSeconds` is the dwell it turns pages at.
   */
  layout: DisplayLayoutSchema,
  /** How each unit's card is drawn — the screen's own setting. */
  cardLayout: CardLayoutSchema,
  /** How many rows a slideshow's slide holds — the screen's own setting. */
  slideGrid: SlideGridSchema,
  /**
   * The registered screen's own name, or null when nobody named a device — a
   * person previewing the site-wide board. A monitor heads itself with it.
   */
  deviceName: t.Nullable(t.String()),
  /**
   * The formations, then the support group.
   *
   * Units in no formation used to be dropped here entirely, on the grounds
   * that the wall answers "how is this formation crewed". Since 2026-09-04 a
   * dozer or a water truck is crewed too, so they arrive as one group at the
   * end rather than disappearing — but as their own group, never mixed into a
   * pit somebody is standing in front of.
   */
  fleets: t.Array(FleetDisplayFleetSchema),
});

export const DeviceSchema = t.Object({
  id: t.String(),
  name: t.String(),
  kind: DeviceKindSchema,
  active: t.Boolean(),
  /** Seconds one subject stays on screen before the display rotates. */
  rotateSeconds: t.Integer(),
  /** How the wall spends itself: one formation at a time, two, or four. */
  layout: DisplayLayoutSchema,
  /** How a fleet wall draws each unit's card. */
  cardLayout: CardLayoutSchema,
  /** How many rows a slide holds; three only on the built-in walls. */
  slideGrid: SlideGridSchema,
  /** Whether this screen plays the timeline's sounds. */
  sound: t.Boolean(),
  /**
   * Fleet walls: which formations to show, in the order the screen shows them.
   * Empty means every fleet.
   */
  fleetIds: t.Array(t.String()),
  /** Fleet walls: formations (`fleet`), or units picked one by one (`unit`). */
  subject: DisplaySubjectSchema,
  /** Unit walls: the picked units in screen order. Empty on a formation wall. */
  unitIds: t.Array(t.String()),
  /** Each pick's unit code, in the same order — named even once stale. */
  unitCodes: t.Array(t.String()),
  online: t.Boolean(),
  lastSeenAt: t.Nullable(t.String()),
  /** Human label derived from lastSeenAt — "baru saja", "6m lalu". */
  lastSeenLabel: t.String(),
  createdAt: t.String(),
});

/**
 * One wall with the running texts of its own, for the form that edits both.
 * Empty texts mean the wall follows the master list.
 */
export const DeviceDetailSchema = t.Composite([
  DeviceSchema,
  t.Object({ runTexts: t.Array(DeviceRunTextSchema) }),
]);

/**
 * A unit a unit wall may be given: active and in Fleet Setting, with the
 * formation it belongs to (`leaderCode`) or none, for support.
 */
export const FleetUnitOptionSchema = t.Object({
  id: t.String(),
  code: t.String(),
  modelName: t.String(),
  groupKind: t.UnionEnum(["fleet", "support"] as const),
  leaderCode: t.Nullable(t.String()),
  area: t.Nullable(t.String()),
});

/** A ticket printer, as the master screen lists it. */
export const PrinterSchema = t.Object({
  id: t.String(),
  name: t.String(),
  /** IPv4 host — what a ticket is written to, and the printer's identity. */
  ip: t.String(),
  port: t.Integer(),
  active: t.Boolean(),
  createdAt: t.String(),
});

export const FingerprintMachineSchema = t.Object({
  id: t.String(),
  name: t.String(),
  /** IPv4 host address — the prober's target, and the machine's identity. */
  ip: t.String(),
  /**
   * The only switch: active is probed, pulled and listened to during a
   * muster; inactive is ignored entirely.
   */
  active: t.Boolean(),
  /** The communication key and SOAP port, per machine rather than assumed. */
  comKey: t.Integer(),
  port: t.Integer(),
  /**
   * The printer this booth prints tickets on, or null while unpaired. One
   * printer belongs to one machine, so pairing a claimed printer is a 409.
   */
  printerId: t.Nullable(t.String()),
  /** Last probe verdict, after the miss-count debounce. */
  online: t.Boolean(),
  /** Last probe that reached the machine; null until one ever has. */
  lastSeenAt: t.Nullable(t.String()),
  /** Last probe attempt — how fresh `online` is. */
  checkedAt: t.Nullable(t.String()),
  /** When the current status began, so a screen can say how long. */
  statusSince: t.Nullable(t.String()),
  createdAt: t.String(),
  /** The paired printer and the prober's last reading of it; null if none. */
  printer: t.Nullable(
    t.Object({
      id: t.String(),
      name: t.String(),
      ip: t.String(),
      port: t.Integer(),
      active: t.Boolean(),
      online: t.Boolean(),
      lastSeenAt: t.Nullable(t.String()),
      checkedAt: t.Nullable(t.String()),
      statusSince: t.Nullable(t.String()),
    })
  ),
  /**
   * Whether a tap here becomes a slip (`modules/fingerprint/model.ts`): the machine
   * answering is not enough when its printer does not.
   */
  health: t.UnionEnum(BOOTH_HEALTH),
});

/** What the monitoring TV renders: the machines, plus its headline counts. */
export const FingerprintDisplaySchema = t.Object({
  servedAt: t.String(),
  total: t.Integer(),
  /** Machine and printer both answering — a tap here prints a slip. */
  ready: t.Integer(),
  /** Everything else: offline, printer down or off, or no printer at all. */
  problems: t.Integer(),
  machines: t.Array(FingerprintMachineSchema),
});

/** One network check result — `unavailable` means "could not ask" (no `ping`). */
const NetcheckStatusSchema = t.UnionEnum(["ok", "fail", "unavailable"]);

/**
 * One machine's on-demand network check (`libs/netcheck.ts`): every check reported
 * on its own, the way the site's `netcheck.sh` prints them, because a machine
 * that drops ICMP but answers 4370 is healthy and one verdict would hide that.
 */
export const FingerprintNetcheckSchema = t.Object({
  id: t.String(),
  finger: t.Object({
    ip: t.String(),
    port: t.Integer(),
    ping: NetcheckStatusSchema,
    web: NetcheckStatusSchema,
    zk: NetcheckStatusSchema,
  }),
  /** Null when the machine has no printer paired. */
  printer: t.Nullable(
    t.Object({
      ip: t.String(),
      port: t.Integer(),
      ping: NetcheckStatusSchema,
      raw: NetcheckStatusSchema,
    })
  ),
});

/* ---------------------------------------------------------------- roster */

/**
 * One monthly upload, with its department and uploader resolved — the same
 * key-and-name bargain `UnitSchema` and `EmployeeSchema` strike.
 *
 * `employeeCount` and `dayCount` are aggregates rather than stored columns: the
 * list shows both, and a stored counter is a number that can be wrong. `month`
 * is the ISO date of the first of the month, which is how it is stored and
 * compared.
 */
export const RosterDocumentSchema = t.Object({
  id: t.String(),
  departmentId: t.String(),
  departmentName: t.String(),
  /** ISO `YYYY-MM-01` — the first of the month the document covers. */
  month: t.String(),
  fileName: t.String(),
  /** Null on a mirrored document: nobody uploaded it. */
  uploadedById: t.Union([t.String(), t.Null()]),
  uploadedByName: t.Union([t.String(), t.Null()]),
  status: RosterDocumentStatusSchema,
  /** Where the days came from — `unggul` is mirrored and read-only. */
  source: t.Union([t.Literal("upload"), t.Literal("unggul")]),
  /** How many distinct people the document rosters. */
  employeeCount: t.Integer(),
  /** How many daily rows it holds in total. */
  dayCount: t.Integer(),
  createdAt: t.String(),
});

export const RosterDocumentPageSchema = pageOf(RosterDocumentSchema);

/** A month that has a roster document in the caller's scope, `YYYY-MM`. */
export const RosterPeriodSchema = t.Object({ month: t.String() });

/**
 * One person's row in a document's grid.
 *
 * `codes` is positional — aligned to the `days` of the page envelope — rather
 * than a list of `{date, code}` pairs, because the grid is a fixed set of
 * columns and repeating the date on all 62,000 cells of a month would roughly
 * double the payload the pagination in D8 exists to bound. `null` is a day the
 * document carries no row for, which validation prevents on import but an
 * older document could still hold.
 */
export const RosterGridRowSchema = t.Object({
  employeeId: t.String(),
  nik: t.String(),
  name: t.String(),
  codes: t.Array(t.Nullable(RosterCodeSchema)),
  /**
   * The days on this row an admin set by hand, so the grid can mark them.
   *
   * Sparse — a list rather than a second positional array — because a month
   * holds a handful of corrections against two thousand cells. Only on a
   * document in force: an archived grid shows what it held, not today's word.
   */
  corrections: t.Array(
    t.Object({
      date: t.String(),
      fromCode: t.Nullable(RosterCodeSchema),
      toCode: RosterCodeSchema,
      reason: t.String(),
      createdByName: t.String(),
      createdAt: t.String(),
    })
  ),
});

/**
 * One correction, live or withdrawn, as the Koreksi Roster screen lists it.
 *
 * Names rather than ids for who made and withdrew it: the list is read by
 * people asking "who changed this", and a uuid answers nobody.
 */
export const RosterCorrectionSchema = t.Object({
  id: t.String(),
  employeeId: t.String(),
  nik: t.String(),
  name: t.String(),
  departmentName: t.String(),
  date: t.String(),
  fromCode: t.Nullable(RosterCodeSchema),
  toCode: RosterCodeSchema,
  reason: t.String(),
  createdByName: t.String(),
  createdAt: t.String(),
  revokedByName: t.Nullable(t.String()),
  revokedAt: t.Nullable(t.String()),
});

/** A page of Koreksi Roster (ADR-0012). */
export const RosterCorrectionPageSchema = pageOf(RosterCorrectionSchema);

/** An account that made a correction, for Dibuat oleh's choices. */
export const RosterCorrectionCreatorSchema = t.Object({
  id: t.String(),
  name: t.String(),
});

/**
 * A page of the grid (design D8).
 *
 * Paginated by *employee*, never by cell: a row split across two pages is not a
 * row. `total` counts the people in the document, so the client can size the
 * pager without holding the month.
 */
export const RosterGridSchema = t.Object({
  /** The document's dates in order — the grid's columns. */
  days: t.Array(t.String()),
  rows: t.Array(RosterGridRowSchema),
  ...pageFields(),
  /**
   * How many people carry each code, over the whole filtered set.
   *
   * Whole set, not this page: "how many are on nights" is a question about the
   * day, and an answer that changed when you turned the page would be worse
   * than no answer. Filtered, though — a search narrows the tally with the
   * table, because a summary of rows you cannot see is a summary of something
   * else.
   *
   * Codes with no cells are absent rather than zero: the legend has 29 entries
   * and a day uses six of them, so listing the rest would bury the six.
   */
  summary: t.Array(t.Object({ code: RosterCodeSchema, count: t.Integer() })),
});

/**
 * The roster in force for one date — the shape the allocation engine reads.
 *
 * `kind` is resolved from the code on the way out and never stored (D2), so a
 * row cannot disagree with the classification.
 */
export const RosterInForceSchema = t.Object({
  employeeId: t.String(),
  nik: t.String(),
  name: t.String(),
  departmentId: t.String(),
  code: RosterCodeSchema,
  kind: RosterCodeKindSchema,
});

/* ------------------------------------------------------ readiness ingest */

/** One sync pass's honest accounting — skipped rows are counted, not hidden. */
export const IngestSyncResultSchema = t.Object({
  fetched: t.Integer(),
  upserted: t.Integer(),
  /** Of those, rows that were not here before — what a person pressed Sync for. */
  inserted: t.Integer(),
  skipped: t.Integer(),
  syncedAt: t.String(),
});

/**
 * What a roster pull did.
 *
 * Not `IngestSyncResultSchema`: a roster mirror answers two questions the
 * readiness snapshots never raise. `deleted` is days the source withdrew, which
 * only a reconciling sync can report, and `unknownCodes` names codes outside
 * our legend — a wrong code produces no error anywhere, so counting it is the
 * only way it is ever seen.
 */
export const RosterSyncResultSchema = t.Object({
  fetched: t.Integer(),
  upserted: t.Integer(),
  inserted: t.Integer(),
  deleted: t.Integer(),
  skippedUnknownNik: t.Integer(),
  unknownCodes: t.Record(t.String(), t.Integer()),
  documents: t.Integer(),
  /** `department|month` left to an upload the pull did not wholly cover. */
  deferred: t.Array(t.String()),
  syncedAt: t.String(),
});

/** Null until the first sync ever lands — a fact the screens must render. */
export const IngestSyncStatusSchema = t.Object({
  lastSyncedAt: t.Nullable(t.String()),
});

/** One person's FTW verdict for one day, as savera reported it. */
export const FtwReadingSchema = t.Object({
  nik: t.String(),
  date: t.String(),
  name: t.String(),
  company: t.Nullable(t.String()),
  department: t.Nullable(t.String()),
  position: t.Nullable(t.String()),
  mess: t.Nullable(t.String()),
  shift: t.Nullable(t.String()),
  sleepMinutes: t.Integer(),
  sleepCategory: t.Nullable(t.String()),
  ftwDecision: t.Nullable(t.String()),
  /** "YYYY-MM-DD HH:MM:SS", source-local. */
  sentAt: t.Nullable(t.String()),
  /**
   * Uploaded after its shift's `ftw-deadline`, so the board refuses it.
   * Computed from the timeline on the way out, never stored: moving the stage
   * moves the flag, and a stored one would be wrong the moment it did.
   */
  late: t.Boolean(),
  /**
   * Set only on a row for somebody who owed an upload and sent none — the
   * "Belum upload" rows. The shift the roster owed it for, since an unsent
   * upload has no send time to place it in a half of the day.
   */
  rosterShift: t.Nullable(t.Union([t.Literal("day"), t.Literal("night")])),
  /**
   * What the roster had this person on that day, in its own code. Null when
   * the roster holds nothing for them — not everybody who uploads is on it.
   */
  rosterCode: t.Nullable(RosterCodeSchema),
  /**
   * The employee's status now — not on the row's date. Null when the NIK
   * matches no employee.
   */
  employeeStatus: t.Nullable(EmployeeStatusSchema),
  /** Standby because the system held them for today's induction. */
  inductionHold: t.Boolean(),
});

export const FtwListSchema = t.Object({
  rows: t.Array(FtwReadingSchema),
  lastSyncedAt: t.Nullable(t.String()),
});

/**
 * A row of Monitoring FTW: the reading plus the upload half it belongs to and
 * its 7-day strip (the six days before its date and the date itself).
 */
export const FtwListRowSchema = t.Object({
  ...FtwReadingSchema.properties,
  /** "1" before noon, "2" from noon: the send time's, or the roster's shift for an unfiled FTW. */
  half: t.Nullable(t.Union([t.Literal("1"), t.Literal("2")])),
  strip: t.Array(t.Union([t.Literal("ok"), t.Literal("bad"), t.Literal("na")])),
});

/** A page of Monitoring FTW (ADR-0012), with the empty state's count. */
export const FtwPageSchema = t.Object({
  rows: t.Array(FtwListRowSchema),
  ...pageFields(),
  lastSyncedAt: t.Nullable(t.String()),
  /** Only when `rows` is empty and Shift narrows the result: the total of the same request across both halves. */
  totalAllHalves: t.Optional(t.Integer()),
});

/**
 * One shift the morning is accountable for: a tap, a rostered shift, or both.
 *
 * A row with `firstInAt` null is someone rostered `D`/`N` who never tapped. A
 * row whose `rosterCode` is neither `D` nor `N` while `firstInAt` is set is
 * someone who tapped on a day the roster does not schedule. Both are states the
 * previous tap-driven list could not express.
 */
export const AttendanceReadingSchema = t.Object({
  nik: t.String(),
  date: t.String(),
  /** Null when the NIK matches no local employee — shown, not hidden. */
  name: t.Nullable(t.String()),
  department: t.Nullable(t.String()),
  /** The job title, not the shift — what the person is here to do. */
  position: t.Nullable(t.String()),
  company: t.Nullable(t.String()),
  /**
   * The roster's word for the day. `null` means we hold no roster for this
   * person at all — a gap in our records, not a contradiction of theirs, and
   * the screen is careful not to report it as one.
   */
  rosterCode: t.Nullable(t.String()),
  /** Null on a rostered shift nobody tapped for — the row exists to say so. */
  firstInAt: t.Nullable(t.String()),
  firstInIp: t.Nullable(t.String()),
  /** The registered machine at that address, falling back to the address. */
  firstInMachine: t.Nullable(t.String()),
  /**
   * Tapped in at or after this person's own shift gate. `null` means the
   * roster does not say which shift they are on, so lateness is unknowable —
   * a different fact from "on time".
   */
  late: t.Nullable(t.Boolean()),
});

export const AttendanceListSchema = t.Object({
  rows: t.Array(AttendanceReadingSchema),
  lastSyncedAt: t.Nullable(t.String()),
});

/** A row of the Attendance screen: the reading plus how it classifies (`ATTENDANCE_STATUSES`). */
export const AttendanceRowSchema = t.Object({
  ...AttendanceReadingSchema.properties,
  status: t.UnionEnum([...ATTENDANCE_STATUSES]),
});

/** A page of Attendance (ADR-0012): `present` and the empty state's count beside the paging fields. */
export const AttendancePageSchema = t.Object({
  rows: t.Array(AttendanceRowSchema),
  ...pageFields(),
  /** The rows with a tap, over the whole filtered set. */
  present: t.Integer(),
  lastSyncedAt: t.Nullable(t.String()),
  /** The shift the desk is asking about now, by the site's clock: what Roster's default (`in.now`) resolved to. */
  deskShift: t.UnionEnum([...ATTENDANCE_SHIFT_CODES]),
  /** Only when `rows` is empty and Roster narrows the result: the total of the same request across every shift. */
  totalAllShifts: t.Optional(t.Integer()),
});

/* ------------------------------------------------- the readiness walls */

/**
 * What the attendance and fit-to-work TVs render.
 *
 * Two states share one shape, as on the fleet wall and for the same reason: a
 * screen must render every answer, and an HTTP error renders as nothing. A
 * null `date` means the timeline cannot say which shift is on; otherwise it is
 * a shift, and an empty `rows` with a zero `total` means nobody is rostered
 * onto it.
 *
 * `rows` is the exception list and is capped; the counts beside it are over
 * the whole roster. They are meant to disagree — that is what tells a reader
 * the screen is showing the worst of a larger number, not all of it.
 */
const WallEnvelope = {
  servedAt: t.String(),
  date: t.Nullable(t.String()),
  shift: t.Nullable(ShiftKindSchema),
  /** Everyone the active roster puts on this shift. */
  total: t.Integer(),
};

export const AttendanceDisplaySchema = t.Object({
  ...WallEnvelope,
  /** Tapped in before this shift's `finger-in` gate. */
  present: t.Integer(),
  /** Tapped in, but at or after it. */
  late: t.Integer(),
  /** Rostered with no IN tap for this shift's half of the day. */
  absent: t.Integer(),
  rows: t.Array(
    t.Object({
      nik: t.String(),
      name: t.String(),
      position: t.Nullable(t.String()),
      department: t.Nullable(t.String()),
      verdict: t.UnionEnum(["pass", "late", "missing"] as const),
      /** "HH:MM:SS" of the IN tap that counted, or null. */
      tappedAt: t.Nullable(t.String()),
    })
  ),
});

/** The attendance TV's tickets: the latest scans of the running shift. */
export const AttendanceScansSchema = t.Object({
  servedAt: t.String(),
  date: t.Nullable(t.String()),
  shift: t.Nullable(ShiftKindSchema),
  /** Oldest first — the order the screen plays them in. */
  scans: t.Array(
    t.Object({
      /** One tap, whichever source saw it; what the screen dedupes on. */
      key: t.String(),
      nik: t.String(),
      name: t.String(),
      /** Cache-buster for the photo URL; null when there is none on file. */
      photoFile: t.Nullable(t.String()),
      /** IN, or OUT when the pull recorded one; a live tap reads IN. */
      status: t.UnionEnum(["IN", "OUT"] as const),
      /** "HH:MM:SS" on the machine's clock. */
      scannedAt: t.String(),
      /** The running shift this scan was shown under. */
      shift: ShiftKindSchema,
      /** savera's sleep category for the shift's date; null when unfiled. */
      ftw: t.Nullable(t.String()),
      /** The unit the slip printed, "SPARE", "-", or null when no slip. */
      unit: t.Nullable(t.String()),
      /** Where the slip sent them; null with no slip or none printed. */
      area: t.Nullable(t.String()),
      bus: t.Nullable(t.String()),
    })
  ),
});

/** One scanned ID card: who this is, and what the muster gave them today. */
export const IdCardSchema = t.Object({
  nik: t.String(),
  name: t.String(),
  /** Cache-buster for the photo URL; null when there is none on file. */
  photoFile: t.Nullable(t.String()),
  photoUrl: t.Nullable(
    t.String({
      description:
        "Where to fetch the photo from, relative to the API origin; null when there is none on file. Send the same `Authorization: Bearer` header as every other call.",
    })
  ),
  department: t.Nullable(t.String()),
  position: t.Nullable(t.String()),
  status: t.UnionEnum(EMPLOYEE_STATUSES, {
    description:
      "The employee's status on the register: `aktif`, `standby` (on the payroll, not to be given a unit) or `nonaktif` (no longer working). Independent of the shift: somebody `nonaktif` who is OFF today still reads `unitReason: off`. Treat a value you do not know as not `aktif`: only `aktif` is ever allocated.",
  }),
  /** The simper codes held, in code order; empty when there are none. */
  simper: t.Array(t.String()),
  simperNo: t.Nullable(t.String()),
  simperTypeName: t.Nullable(t.String()),
  simperExp: t.Nullable(
    t.String({
      description:
        "The SIMPER card's expiry, `YYYY-MM-DD`. One date for the whole card: every code in `simper` lapses with it.",
    })
  ),
  /**
   * The shift this card is about: the running one if the person is rostered
   * to it, else the next one if they are rostered to that, else the running
   * one — the same shift their own `/me/shift` is about. Null when the
   * timeline cannot name a running shift.
   */
  shift: t.Nullable(ShiftKindSchema),
  /** The roster code in force for that shift's date — D, N, OFF, CR… */
  roster: t.Nullable(t.String()),
  /**
   * The three days after that date, in date order, with the roster's own
   * codes as `roster` has them. A day the roster does not state is left out,
   * so the array is empty when nothing is published or no shift is running.
   */
  upcomingRoster: t.Array(t.Object({ date: t.String(), code: t.String() })),
  /**
   * A unit code, "SPARE", or null when allocation is not about them, or they
   * are not rostered to the shift (off, travelling, on leave) and the board
   * did not place them by hand.
   */
  unit: t.Nullable(t.String()),
  unitSource: t.Nullable(
    t.UnionEnum(["board", "manual", "plan"] as const, {
      description:
        "Whose word `unit` is: `board` (the shift's board decided it, SPARE included), `manual` (placed by hand on the board), or `plan` (no board yet: the standing plan, not final). Null exactly when `unit` is.",
    })
  ),
  unitReason: t.Nullable(
    t.UnionEnum(["off", ...NOT_ALLOCATED_REASONS] as const, {
      description:
        "Why `unit` is null: `off` (not working on this shift: OFF, TRV, CR, leave…), `employee-not-active` (employee status standby or nonaktif), or `position-not-allocated` (a position allocation is not about). Checked in that order, as on the person's own /me/shift. Set exactly when `unit` is null and a shift is running; null otherwise.",
    })
  ),
  /** Null unless `unit` is a real unit: not `SPARE`, not null. */
  unitClassName: t.Nullable(t.String()),
  unitTypeName: t.Nullable(t.String()),
  unitKind: t.Nullable(UnitKindSchema),
  area: t.Nullable(t.String()),
  bus: t.Nullable(t.String()),
  /** "HH:MM:SS" of the first IN tap of that shift. */
  checkInAt: t.Nullable(t.String()),
});

/**
 * Every card a reader may open, for scanning without signal (2026-12-02).
 * Each item is `IdCardSchema` itself, so the list cannot drift from the scan.
 */
export const IdCardListSchema = t.Object({
  generatedAt: t.String({
    description:
      "When this list was assembled, as an ISO instant. Not part of the ETag.",
    examples: ["2026-12-02T21:41:00.000Z"],
  }),
  cards: t.Array(IdCardSchema, {
    description:
      "One card per person, in NIK order, each exactly what `GET /v1/id-card/{nik}` answers for them.",
  }),
});

export const FitWorkDisplaySchema = t.Object({
  ...WallEnvelope,
  /** Uploaded something, whatever it said. */
  filed: t.Integer(),
  passed: t.Integer(),
  /** Told to rest first — a part of `allocFailed`. */
  rest: t.Integer(),
  /** Filed and refused: the clinic's answer, or an upload past the deadline. */
  ftwFailed: t.Integer(),
  /** Everyone who cannot be given a unit. `missing + rest + ftwFailed`. */
  allocFailed: t.Integer(),
  missing: t.Integer(),
  rows: t.Array(
    t.Object({
      nik: t.String(),
      name: t.String(),
      position: t.Nullable(t.String()),
      department: t.Nullable(t.String()),
      company: t.Nullable(t.String()),
      verdict: t.UnionEnum([
        "pass",
        "fail",
        "late",
        "missing",
        "unreadable",
        "not-required",
      ] as const),
      /** savera's sleep minutes, null when nothing was filed. */
      sleepMinutes: t.Nullable(t.Integer()),
      sleepCategory: t.Nullable(t.String()),
      /** savera's own decision wording, beside its category. */
      ftwDecision: t.Nullable(t.String()),
      /** Which refusal this is, decided on the server so the wall cannot
          disagree with the tiles above it. */
      group: t.UnionEnum([
        "none",
        "ftwFail",
        "allocFail",
        "rest",
        "fit",
      ] as const),
      /** "HH:MM:SS" the upload landed. */
      sentAt: t.Nullable(t.String()),
    })
  ),
});

/* ----------------------------------------------------------- the dashboard */

/**
 * The dashboard's payload. Every section is nullable, and null means "no card
 * here" — not that the number is zero. A section is null when the caller holds
 * no grant for it; the two people sections are also null when the caller's
 * scope holds no Operator; and a `self` caller is sent `date`, `shift` and
 * `me` only, every other section null whatever its grants.
 */
export const DashboardSchema = t.Object({
  /** Site-local today, so the screen never re-derives it from a UTC instant. */
  date: t.String(),
  /**
   * The shift every people-shaped figure below is about: before noon the day
   * shift, from noon onwards the night one. Sent for the same reason `date`
   * is — the reader's clock is not the site's.
   */
  shift: ShiftKindSchema,
  /**
   * Tidak tap: the Operators rostered for the shift, and how many have an IN
   * tap in that shift's own column. Operators only — a non-operator's missing
   * tap is not a shortfall anybody can act on, and UNIVERSE does not read every
   * machine they clock in on. Gated on the `attendance` grant.
   */
  operatorTaps: t.Nullable(
    t.Object({ scheduled: t.Integer(), tapped: t.Integer() })
  ),
  /**
   * Only the people the FTW rule obliges — an excavator operator files, a
   * payroll clerk on the same roster never does. `scheduled` is therefore
   * smaller than the roster (and than `operatorTaps.scheduled` when an
   * Operator's units ask for no filing): only some of the shift owes one.
   */
  ftw: t.Nullable(
    t.Object({
      scheduled: t.Integer(),
      followUp: t.Integer(),
      missing: t.Integer(),
    })
  ),
  units: t.Nullable(
    t.Object({
      active: t.Integer(),
      breakdown: t.Integer(),
      standby: t.Integer(),
      /** The first few by code; the count above says how many there are. */
      breakdownCodes: t.Array(t.String()),
    })
  ),
  /** When the two external sources last answered; null when never. */
  ingest: t.Nullable(
    t.Object({
      ftwSyncedAt: t.Nullable(t.String()),
      fingerSyncedAt: t.Nullable(t.String()),
    })
  ),
  /**
   * One line per shift that has a board today; a shift with none is simply
   * absent, which is how the screen says "not generated yet" without
   * inventing a zero. `generatedAt` is an ISO instant, to be rendered as a
   * clock at site rather than sliced.
   */
  allocation: t.Nullable(
    t.Array(
      t.Object({
        shift: ShiftKindSchema,
        generatedAt: t.String(),
        slots: t.Integer(),
        filled: t.Integer(),
      })
    )
  ),
  /**
   * The dashboard's four charts, or null when the caller lacks any of the
   * three grants they are made of. One shift, one categorisation.
   */
  analytics: t.Nullable(
    t.Object({
      /** Every operator this shift has, by category and by what stops them. */
      operators: t.Array(
        t.Object({
          category: t.String(),
          ready: t.Integer(),
          noFinger: t.Integer(),
          noFtw: t.Integer(),
        })
      ),
      /** Of those, the ones with no unit of their own. */
      spares: t.Array(
        t.Object({ category: t.String(), operators: t.Integer() })
      ),
      /** Of those, the ones savera has told to rest. */
      resting: t.Array(
        t.Object({ category: t.String(), operators: t.Integer() })
      ),
      /** The machines allocation is about, by class. */
      equipment: t.Array(
        t.Object({
          unitClass: t.String(),
          qty: t.Integer(),
          ready: t.Integer(),
          running: t.Integer(),
        })
      ),
    })
  ),
  /** The signed-in person's own day; null when the account has no NIK. */
  me: t.Nullable(
    t.Object({
      name: t.String(),
      nik: t.String(),
      /**
       * Whether the person is an Operator (GLOSSARY), by the one rule the
       * Tidak tap card and the charts share. A non-operator's strip is roster
       * and tap only: an FTW and a unit never apply to them.
       */
      operator: t.Boolean(),
      rosterCode: t.Nullable(RosterCodeSchema),
      ftwDecision: t.Nullable(t.String()),
      tappedAt: t.Nullable(t.String()),
      unitCode: t.Nullable(t.String()),
      unitSource: t.Nullable(t.UnionEnum(["plan", "spare", "manual"] as const)),
    })
  ),
});
