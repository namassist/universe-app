import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNotNull,
  like,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Elysia, t } from "elysia";
import {
  BUILT_IN_FLEET_DEVICE_IDS,
  CARD_LAYOUTS,
  DEFAULT_PAGE_SIZE,
  DEVICE_ID_PREFIX,
  DEVICE_ONLINE_WINDOW_SECONDS,
  deviceFilterSpecOf,
  DISPLAY_LAYOUTS,
  DISPLAY_ROUTE_OF_KIND,
  DISPLAY_SUBJECTS,
  isDeviceConnection,
  isDeviceSound,
  isDeviceStatus,
  parseFilters,
  SPARE_DEVICE_ID,
  SPARE_DEVICE_NAME,
  SUPPORT_DEVICE_ID,
  SUPPORT_DEVICE_NAME,
  type AccessMode,
  type DeviceKind,
  type DisplayLayout,
  type DisplaySubject,
  type SlideGrid,
  type EffectivePermissions,
  type MenuSlug,
  type RunTextColor,
} from "@universe/contracts";

import { invalidateDevice } from "@utils";
import { requireAuth } from "../../plugins/auth";
import { hazardSentence, MAX_HAZARDS } from "../notice/service";
import {
  DEVICE_COOKIE,
  cookieAttributes,
  createSession,
} from "../auth/service";
import {
  db,
  isUniqueViolation,
  schema,
  type DeviceRow,
  type Transaction,
} from "../../db/index";
import { env } from "../../env";
import { validationIssues } from "../../libs/validation-issues";
import { takesPartInAllocation } from "../allocation/service";
import { redis } from "../../libs/redis";
import { nextDeviceId } from "./device-id";
import { nextSoundCue } from "./sound-cue";
import { literalExact, literalPattern } from "../../libs/like";
import { choiceWhere, flagWhere } from "../../libs/filter-where";
import { pageOf } from "../../libs/page";
import {
  CardLayoutSchema,
  SlideGridSchema,
  DeviceDetailSchema,
  DeviceKindSchema,
  DeviceRunTextSchema,
  DeviceSchema,
  DisplayContentSchema,
  DisplayLayoutSchema,
  DisplaySubjectSchema,
  ErrorSchema,
  FieldRefusalSchema,
  FleetUnitOptionSchema,
  RequiredDeviceKindSchema,
} from "../../libs/schemas";

/**
 * Long enough to walk to the TV, short enough that a link left in a chat
 * thread is dead by the time anyone else reads it.
 */
const PAIRING_TTL_SECONDS = 15 * 60;

const pairingKey = (token: string) => `pairing:${token}`;

/**
 * Which menu governs a device kind. A caller must hold the grant on the menu
 * the *device* belongs to, not merely on one display menu — otherwise a role
 * scoped to the fleet board could revoke an attendance TV.
 */
const MENU_OF_KIND: Record<DeviceKind, MenuSlug> = {
  att: "display-attendance",
  fleet: "display-fleet",
  fitwork: "display-fitwork",
  fingerprint: "monitoring-fingerprint",
};

/** Any display menu opens the registry; the handler narrows by kind. */
const DISPLAY_MENUS: MenuSlug[] = [
  "display-attendance",
  "display-fleet",
  "display-fitwork",
  "monitoring-fingerprint",
];

function mayTouch(
  permissions: EffectivePermissions,
  kind: DeviceKind,
  mode: AccessMode
): boolean {
  const held = permissions[MENU_OF_KIND[kind]];
  if (held === undefined) return false;
  return mode === "view" ? true : held === "manage";
}

/** 404 for an unknown device, 403 for one whose display menu the caller lacks. */
async function refuseUnlessOwned(
  id: string,
  permissions: EffectivePermissions
): Promise<{
  status: 403 | 404;
  body: { code: string; message: string };
} | null> {
  const [row] = await db
    .select({ kind: schema.devices.kind })
    .from(schema.devices)
    .where(eq(schema.devices.id, id))
    .limit(1);
  if (!row)
    return {
      status: 404,
      body: { code: "device_not_found", message: "Perangkat tidak ditemukan" },
    };
  if (!mayTouch(permissions, row.kind, "manage"))
    return {
      status: 403,
      body: {
        code: "forbidden",
        message: "Tidak punya akses ke layar tersebut",
      },
    };
  return null;
}

function lastSeenLabel(at: Date | null): string {
  if (!at) return "belum pernah";
  const seconds = Math.max(0, Math.floor((Date.now() - at.getTime()) / 1000));
  if (seconds < 60) return "baru saja";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}j lalu`;
  return `${Math.floor(hours / 24)}h lalu`;
}

/**
 * Online is derived from the heartbeat, never assumed: an anonymous URL cannot
 * produce it, which is the reason a TV has to identify itself at all.
 */
function toDevice(
  row: DeviceRow,
  fleetIds: string[] = [],
  units: UnitPick[] = []
) {
  const online =
    row.active &&
    row.lastSeenAt !== null &&
    Date.now() - row.lastSeenAt.getTime() < DEVICE_ONLINE_WINDOW_SECONDS * 1000;
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    active: row.active,
    rotateSeconds: row.rotateSeconds,
    layout: row.layout,
    cardLayout: row.cardLayout,
    slideGrid: row.slideGrid,
    sound: row.sound,
    /** Empty means every fleet — see `device_fleets`. */
    fleetIds,
    subject: row.subject,
    /** A unit wall's picks in screen order; empty on a formation wall. */
    unitIds: units.map((u) => u.id),
    unitCodes: units.map((u) => u.code),
    online,
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    lastSeenLabel: lastSeenLabel(row.lastSeenAt),
    createdAt: row.createdAt.toISOString(),
  };
}

/** How long one subject may stay on screen. */
const MIN_ROTATE_SECONDS = 3;
const MAX_ROTATE_SECONDS = 600;

/**
 * The fleet picks of many devices, in one query rather than one per row — a
 * registry of twenty TVs must not cost twenty round trips to list.
 */
/**
 * Make sure the support wall exists, without ever overwriting it.
 *
 * `onConflictDoNothing` rather than an upsert: the row is created once and
 * then belongs to whoever set its dwell. Called from the list read because
 * that is the first thing the Display menu does, so the screen is there the
 * first time anybody looks — no seed step to remember, and no migration that
 * would put it only on databases that ran it.
 */
async function ensureSupportDevice(): Promise<void> {
  /* And the spare wall beside it, on the same terms (2026-09-15). */
  await db
    .insert(schema.devices)
    .values([
      {
        id: SUPPORT_DEVICE_ID,
        name: SUPPORT_DEVICE_NAME,
        kind: "fleet",
        layout: "slideshow",
      },
      {
        id: SPARE_DEVICE_ID,
        name: SPARE_DEVICE_NAME,
        kind: "fleet",
        layout: "slideshow",
      },
    ])
    .onConflictDoNothing();
}

/**
 * Mark a wall as changed by an admin: the key of the list order. Spelled out
 * at each admin act rather than hung on the column as `$onUpdate`, because the
 * heartbeat updates the same row and a TV's own activity must never move it.
 */
const stampedNow = () => ({ updatedAt: sql`now()` });

async function fleetPicksOf(deviceIds: string[]) {
  const picks = new Map<string, string[]>();
  if (!deviceIds.length) return picks;
  const rows = await db
    .select({
      deviceId: schema.deviceFleets.deviceId,
      fleetId: schema.deviceFleets.fleetId,
    })
    .from(schema.deviceFleets)
    .where(inArray(schema.deviceFleets.deviceId, deviceIds))
    // Pick order is the screen's own order — the sequence a slideshow rotates
    // through and the quadrant a monitor draws. Returning it unsorted would
    // reshuffle a wall every time the admin page reloaded.
    .orderBy(schema.deviceFleets.sortOrder);
  for (const row of rows) {
    const list = picks.get(row.deviceId);
    if (list) list.push(row.fleetId);
    else picks.set(row.deviceId, [row.fleetId]);
  }
  return picks;
}

/**
 * Replace a device's fleet picks wholesale, the same contract the running texts
 * PUT uses: an empty list is how a screen is handed back to "every fleet",
 * which a merge could never express.
 *
 * Refuses a pick on a screen that is not a fleet wall — storing rows nothing
 * will ever read is how a setting comes to look configured and do nothing.
 */
async function fleetPickRefusal(
  kind: DeviceKind,
  fleetIds: readonly string[]
): Promise<{ code: string; message: string } | null> {
  const wanted = [...new Set(fleetIds)];
  if (wanted.length && kind !== "fleet")
    return {
      code: "validation_failed",
      message: "Hanya display fleet yang bisa dibatasi ke fleet tertentu",
    };

  if (wanted.length) {
    const found = await db
      .select({ id: schema.fleets.id })
      .from(schema.fleets)
      .where(inArray(schema.fleets.id, wanted));
    if (found.length !== wanted.length)
      return {
        code: "fleet_not_found",
        message: "Sebagian fleet yang dipilih sudah tidak ada",
      };
  }
  return null;
}

/**
 * Write the picks `fleetPickRefusal` accepted, inside the caller's
 * transaction: every check runs before the first write, so a refused request
 * leaves the screen exactly as it was.
 */
async function writeFleetPicks(
  tx: Transaction,
  deviceId: string,
  fleetIds: readonly string[]
) {
  const wanted = [...new Set(fleetIds)];
  await tx
    .delete(schema.deviceFleets)
    .where(eq(schema.deviceFleets.deviceId, deviceId));
  if (wanted.length)
    await tx
      .insert(schema.deviceFleets)
      .values(
        wanted.map((fleetId, sortOrder) => ({ deviceId, fleetId, sortOrder }))
      );
}

type UnitPick = { id: string; code: string };

/**
 * The unit picks of many devices, in pick order — one query, as above. With
 * each unit's code, so a pick Fleet Setting no longer offers can still be
 * named on the form that flags it.
 */
async function unitPicksOf(deviceIds: string[]) {
  const picks = new Map<string, UnitPick[]>();
  if (!deviceIds.length) return picks;
  const rows = await db
    .select({
      deviceId: schema.deviceUnits.deviceId,
      id: schema.deviceUnits.unitId,
      code: schema.units.code,
    })
    .from(schema.deviceUnits)
    .innerJoin(schema.units, eq(schema.units.id, schema.deviceUnits.unitId))
    .where(inArray(schema.deviceUnits.deviceId, deviceIds))
    .orderBy(schema.deviceUnits.sortOrder);
  for (const { deviceId, id, code } of rows) {
    const list = picks.get(deviceId);
    if (list) list.push({ id, code });
    else picks.set(deviceId, [{ id, code }]);
  }
  return picks;
}

type Refusal = { code: string; message: string };

/**
 * What a fleet wall would be after this request, judged whole (owner,
 * 2026-11-05). A unit wall is a slideshow of at least one unit and carries no
 * formation picks; a formation wall carries no unit picks and, unless built
 * in, two rows. Judged on the result rather than on the fields sent, so a
 * request cannot reach a state no single field would be refused for.
 */
function wallRefusal(wall: {
  kind: DeviceKind;
  subject: DisplaySubject;
  layout: DisplayLayout;
  slideGrid: SlideGrid;
  builtIn: boolean;
  fleetIds: readonly string[] | undefined;
  /** The unit picks the wall will hold: sent, or kept. */
  unitCount: number;
  unitIdsSent: boolean;
}): Refusal | null {
  if (wall.subject === "unit") {
    if (wall.kind !== "fleet")
      return {
        code: "validation_failed",
        message: "Hanya display fleet yang bisa menampilkan per unit",
      };
    if (wall.builtIn)
      return {
        code: "device_locked",
        message: "Layar fleet bawaan selalu menampilkan grupnya sendiri",
      };
    if (wall.fleetIds?.length)
      return {
        code: "subject_mismatch",
        message: "Layar per unit tidak memakai pilihan fleet",
      };
    if (wall.layout !== "slideshow")
      return {
        code: "unit_wall_slideshow_only",
        message: "Layar per unit selalu tampil sebagai slideshow",
      };
    if (wall.unitCount === 0)
      return {
        code: "units_required",
        message: "Pilih minimal satu unit untuk layar per unit",
      };
    return null;
  }
  if (wall.unitIdsSent && wall.unitCount > 0)
    return {
      code: "subject_mismatch",
      message: "Pilihan unit hanya untuk layar per unit",
    };
  /*
   * Three rows only where they can fill. A formation holds at most eleven
   * units, so on its wall a third row is blank on every turn and only shrinks
   * the cards above it; support, spare and a unit wall have no such limit.
   */
  if (!wall.builtIn && wall.slideGrid === "6x3")
    return {
      code: "slide_grid_built_in_only",
      message:
        "Tiga baris hanya tersedia untuk layar per unit, Fleet Support dan Fleet Spare",
    };
  return null;
}

/**
 * Refuses unit picks outside Fleet Setting: inactive, in no formation and not
 * support, or not a unit at all. Only what allocation crews has a card to show.
 */
async function unitPickRefusal(unitIds: string[]): Promise<Refusal | null> {
  if (!unitIds.length) return null;
  const found = await db
    .select({ id: schema.units.id })
    .from(schema.units)
    .where(
      and(
        inArray(schema.units.id, unitIds),
        eq(schema.units.active, true),
        takesPartInAllocation(schema.units.id, schema.units.fleetSupport)
      )
    );
  if (found.length === unitIds.length) return null;
  return {
    code: "unit_not_in_fleet_setting",
    message:
      "Sebagian unit yang dipilih tidak aktif atau tidak ada di Fleet Setting",
  };
}

/** Replace a unit wall's picks wholesale, in the order given. */
async function writeUnitPicks(
  tx: Transaction,
  deviceId: string,
  unitIds: readonly string[]
) {
  await tx
    .delete(schema.deviceUnits)
    .where(eq(schema.deviceUnits.deviceId, deviceId));
  if (unitIds.length)
    await tx
      .insert(schema.deviceUnits)
      .values(
        unitIds.map((unitId, sortOrder) => ({ deviceId, unitId, sortOrder }))
      );
}

const DevicePageSchema = pageOf(DeviceSchema);

/**
 * The row's `online` flag as a clause: switched on and heard from inside the
 * window. The cutoff is read from the clock at each request, and the test is
 * strict, exactly as `toDevice` reads it, so the filter and the badge agree
 * down to the boundary.
 */
const onlineNow = (): SQL => {
  const cutoff = new Date(Date.now() - DEVICE_ONLINE_WINDOW_SECONDS * 1000);
  // Never null: a wall with no heartbeat is false, so `not` of it is true.
  return sql`(${and(
    eq(schema.devices.active, true),
    isNotNull(schema.devices.lastSeenAt),
    gt(schema.devices.lastSeenAt, cutoff)
  )})`;
};

/**
 * What narrows the wall list: its kind, the search on name and ID, and the
 * filters, one clause for the page and for the count. A wall's kind is never a
 * filter the admin chooses, so it is always part of the clause. A kind reads
 * only the filters it offers (`deviceFilterSpecOf`): Subjek, Layout and
 * Tampilan kartu sent for any other kind than fleet are ignored.
 */
function wallWhere(query: {
  kind: DeviceKind;
  q?: string;
  status?: string;
  connection?: string;
  sound?: string;
  subject?: string;
  layout?: string;
  cardLayout?: string;
}): SQL | undefined {
  const needle = query.q?.trim();
  const filters = parseFilters(deviceFilterSpecOf(query.kind), (name) =>
    name in query
      ? (query as Record<string, string | undefined>)[name]
      : undefined
  );
  const pattern = needle ? literalPattern(needle) : null;
  const oneOf = (values: readonly string[]) => (v: string) =>
    values.includes(v);
  return and(
    eq(schema.devices.kind, query.kind),
    pattern
      ? or(
          ilike(schema.devices.name, pattern),
          ilike(schema.devices.id, pattern)
        )
      : undefined,
    flagWhere(
      schema.devices.active,
      filters.status,
      isDeviceStatus,
      (v) => v === "active"
    ),
    flagWhere(
      onlineNow(),
      filters.connection,
      isDeviceConnection,
      (v) => v === "online"
    ),
    flagWhere(
      schema.devices.sound,
      filters.sound,
      isDeviceSound,
      (v) => v === "yes"
    ),
    choiceWhere(
      schema.devices.subject,
      filters.subject,
      oneOf(DISPLAY_SUBJECTS)
    ),
    choiceWhere(schema.devices.layout, filters.layout, oneOf(DISPLAY_LAYOUTS)),
    choiceWhere(
      schema.devices.cardLayout,
      filters.cardLayout,
      oneOf(CARD_LAYOUTS)
    )
  );
}

type RunTextInput = { text: string; color: RunTextColor };

/**
 * Replace a wall's own running texts wholesale, inside the caller's
 * transaction. Empty is how a wall is handed back to the master list, which a
 * merge could never express; a blank line is dropped, never stored.
 */
async function writeRunTexts(
  tx: Transaction,
  deviceId: string,
  runTexts: readonly RunTextInput[]
) {
  await tx
    .delete(schema.deviceRunTexts)
    .where(eq(schema.deviceRunTexts.deviceId, deviceId));
  const rows = runTexts
    .map((r, ord) => ({
      deviceId,
      text: r.text.trim(),
      color: r.color,
      ord,
    }))
    .filter((r) => r.text.length > 0);
  if (rows.length) await tx.insert(schema.deviceRunTexts).values(rows);
}

/** A wall's own running texts in screen order, empty when it follows master. */
async function runTextsOf(deviceId: string) {
  const rows = await db
    .select({
      text: schema.deviceRunTexts.text,
      color: schema.deviceRunTexts.color,
    })
    .from(schema.deviceRunTexts)
    .where(eq(schema.deviceRunTexts.deviceId, deviceId))
    .orderBy(asc(schema.deviceRunTexts.ord));
  return rows.map((r) => ({ text: r.text, color: r.color as RunTextColor }));
}

/** A refusal of one field of the form, in the shape the 422 of a schema has. */
const fieldRefusal = (field: string, message: string) => ({
  code: "validation_failed",
  message,
  issues: [{ field, message }],
});

/** The units of the picker beside a formation's leader code, for the label. */
const leaderUnit = alias(schema.units, "leader_unit");

export const devicesRoutes = new Elysia({
  prefix: "/devices",
  tags: ["devices"],
})
  .use(requireAuth)
  /*
   * A schema refusal names the field the form renders. A list's entry is named
   * by its list: the unit picker is one control, so `unitIds/0` is `unitIds`.
   */
  .onError(({ code, error, status }) => {
    if (code !== "VALIDATION") return;
    return status(422, {
      code: "validation_failed",
      message: "Request failed validation",
      issues: validationIssues(error, { byTopField: true }),
    });
  })

  /**
   * Pairing consumption is deliberately unauthenticated — the token *is* the
   * credential, and it is single-use and expiring. Declared before /:id so the
   * token is never parsed as a device id.
   */
  .get(
    "/pair/:token",
    async ({ params, cookie, redirect, status }) => {
      // GETDEL: consumed exactly once, so a replayed link finds nothing.
      const deviceId = await redis.getdel(pairingKey(params.token));
      if (!deviceId)
        return status(401, {
          code: "pairing_invalid",
          message: "Link pairing sudah dipakai atau kedaluwarsa",
        });

      const [device] = await db
        .select()
        .from(schema.devices)
        .where(eq(schema.devices.id, deviceId))
        .limit(1);
      if (!device || !device.active)
        return status(401, {
          code: "pairing_invalid",
          message: "Perangkat tidak aktif",
        });

      const session = await createSession("device", device.id, "cookie");
      cookie[DEVICE_COOKIE]!.set({
        value: session.id,
        ...cookieAttributes(session.maxAge),
      });
      // The kiosk page is served by the web app, not by this API. The cookie
      // is still set on the API's origin, which is where the TV's data
      // requests go — under a same-origin deployment the two coincide.
      const web = env.CORS_ORIGINS[0] ?? "";
      return redirect(`${web}${DISPLAY_ROUTE_OF_KIND[device.kind]}`, 302);
    },
    {
      params: t.Object({ token: t.String({ minLength: 1 }) }),
      response: { 401: ErrorSchema },
      detail: { summary: "Consume a pairing link and issue a device session" },
    }
  )

  .get(
    "/",
    async ({ query, permissions, status }) => {
      if (!mayTouch(permissions, query.kind, "view"))
        return status(403, {
          code: "forbidden",
          message: "Tidak punya akses ke layar tersebut",
        });
      await ensureSupportDevice();
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const where = wallWhere(query);
      /* Switched-off walls last, then the wall an admin changed most
         recently, so the one just touched is where the admin looks. Built-in
         walls are ordered by the same rule, not pinned. */
      const [pageRows, [totals]] = await Promise.all([
        db
          .select()
          .from(schema.devices)
          .where(where)
          .orderBy(
            desc(schema.devices.active),
            desc(schema.devices.updatedAt),
            desc(schema.devices.createdAt),
            asc(schema.devices.name),
            asc(schema.devices.id)
          )
          .limit(pageSize)
          .offset((page - 1) * pageSize),
        db.select({ total: count() }).from(schema.devices).where(where),
      ]);
      const ids = pageRows.map((r) => r.id);
      const [picks, units] = await Promise.all([
        fleetPicksOf(ids),
        unitPicksOf(ids),
      ]);
      return {
        rows: pageRows.map((r) =>
          toDevice(r, picks.get(r.id) ?? [], units.get(r.id) ?? [])
        ),
        total: totals?.total ?? 0,
        page,
        pageSize,
      };
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "view" },
      query: t.Object({
        kind: RequiredDeviceKindSchema,
        q: t.Optional(t.String()),
        // `operator.value` filters (ADR-0013): see `DEVICE_FILTER_SPEC`.
        status: t.Optional(t.String()),
        connection: t.Optional(t.String()),
        sound: t.Optional(t.String()),
        // Fleet walls only; ignored for any other kind.
        subject: t.Optional(t.String()),
        layout: t.Optional(t.String()),
        cardLayout: t.Optional(t.String()),
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: DevicePageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "A page of display walls of one kind with their online state",
        description:
          "Paged (ADR-0012): no unbounded mode. `kind` is required and the caller must hold the grant on that kind's menu (403 otherwise). A page past the end answers no rows and the true total. `q` searches the name and the ID; filters are `operator.value` (ADR-0013): `status` (active, inactive), `connection` (online, offline: the row's own `online` flag, one three-minute window), `sound` (yes, no) and, on `kind=fleet` only, `subject` (fleet, unit), `layout` (slideshow, monitor-2, monitor-4) and `cardLayout` (overlay, identity); fleet-only filters sent for another kind are ignored. Order: switched-off last, then most recently changed by an admin, created, name, id.",
      },
    }
  )

  /**
   * The ID the add form suggests: the kind's prefix, the highest number in use
   * plus one. Static, so it is matched before the `/:id` routes below.
   */
  .get(
    "/next-id",
    async ({ query, permissions, status }) => {
      if (!mayTouch(permissions, query.kind, "manage"))
        return status(403, {
          code: "forbidden",
          message: "Tidak punya akses ke layar tersebut",
        });
      const prefix = DEVICE_ID_PREFIX[query.kind];
      const taken = await db
        .select({ id: schema.devices.id })
        .from(schema.devices)
        .where(like(schema.devices.id, `${literalExact(prefix)}%`));
      return {
        id: nextDeviceId(
          prefix,
          taken.map((r) => r.id)
        ),
      };
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "manage" },
      query: t.Object({ kind: RequiredDeviceKindSchema }),
      response: {
        200: t.Object({ id: t.String() }),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "The next free wall ID for a kind",
        description:
          "The kind's prefix plus the highest number in use plus one, two digits at least. A suggestion: the create refuses an ID already taken.",
      },
    }
  )

  /**
   * The units a unit wall may be given: active and in Fleet Setting, with
   * their formation's leader (or none, for support) and work area — what the
   * admin needs to tell two units apart. Static, so it is matched before the
   * `/:id` routes below.
   */
  .get(
    "/fleet-units",
    async () => {
      const rows = await db
        .select({
          id: schema.units.id,
          code: schema.units.code,
          modelName: schema.unitModels.name,
          area: schema.units.workArea,
          leaderCode: leaderUnit.code,
        })
        .from(schema.units)
        .innerJoin(
          schema.unitModels,
          eq(schema.unitModels.id, schema.units.modelId)
        )
        .leftJoin(
          schema.fleetUnits,
          eq(schema.fleetUnits.unitId, schema.units.id)
        )
        .leftJoin(
          schema.fleets,
          or(
            eq(schema.fleets.leaderUnitId, schema.units.id),
            eq(schema.fleets.id, schema.fleetUnits.fleetId)
          )
        )
        .leftJoin(leaderUnit, eq(leaderUnit.id, schema.fleets.leaderUnitId))
        .where(
          and(
            eq(schema.units.active, true),
            takesPartInAllocation(schema.units.id, schema.units.fleetSupport)
          )
        )
        .orderBy(asc(schema.units.code));
      return rows.map((r) => ({
        ...r,
        groupKind: r.leaderCode ? ("fleet" as const) : ("support" as const),
      }));
    },
    {
      auth: { menu: "display-fleet", mode: "view" },
      response: {
        200: t.Array(FleetUnitOptionSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "Units a per-unit fleet wall may show" },
    }
  )

  /**
   * One wall with its running texts, for the form that edits both. The same
   * answer for an unknown id and for a kind the caller's grants do not cover,
   * so the route does not say which walls exist. Declared after the static
   * routes above, which must never be read as an id.
   */
  .get(
    "/:id",
    async ({ params, permissions, status }) => {
      const [row] = await db
        .select()
        .from(schema.devices)
        .where(eq(schema.devices.id, params.id))
        .limit(1);
      if (!row || !mayTouch(permissions, row.kind, "view"))
        return status(404, {
          code: "device_not_found",
          message: "Perangkat tidak ditemukan",
        });
      const [picks, units, runTexts] = await Promise.all([
        fleetPicksOf([row.id]),
        unitPicksOf([row.id]),
        runTextsOf(row.id),
      ]);
      return {
        ...toDevice(row, picks.get(row.id) ?? [], units.get(row.id) ?? []),
        runTexts,
      };
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "view" },
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: {
        200: DeviceDetailSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "One display device with its own running texts" },
    }
  )

  .post(
    "/",
    async ({ body, permissions, status }) => {
      if (!body.id.trim())
        return status(422, fieldRefusal("id", "ID tidak boleh kosong"));
      if (!body.name.trim())
        return status(422, fieldRefusal("name", "Nama tidak boleh kosong"));
      if (BUILT_IN_FLEET_DEVICE_IDS.includes(body.id.trim()))
        return status(422, {
          code: "reserved_id",
          message: `ID "${body.id.trim()}" dipakai layar fleet bawaan`,
        });
      if (!mayTouch(permissions, body.kind, "manage"))
        return status(403, {
          code: "forbidden",
          message: "Tidak punya akses ke layar tersebut",
        });
      const subject = body.subject ?? "fleet";
      const unitIds = [...new Set(body.unitIds ?? [])];
      const refusal =
        wallRefusal({
          kind: body.kind,
          subject,
          layout: body.layout ?? "slideshow",
          slideGrid: body.slideGrid ?? "6x2",
          builtIn: false,
          fleetIds: body.fleetIds,
          unitCount: unitIds.length,
          unitIdsSent: body.unitIds !== undefined,
        }) ??
        (subject === "unit"
          ? await unitPickRefusal(unitIds)
          : await fleetPickRefusal(body.kind, body.fleetIds ?? []));
      if (refusal) return status(422, refusal);
      try {
        const row = await db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(schema.devices)
            .values({
              id: body.id.trim(),
              name: body.name.trim(),
              kind: body.kind,
              // Registered inactive-until-paired would strand a TV nobody can
              // pair, so it is active and revocable instead — the pairing link is
              // the gate, and deactivation ends the session on the next request.
              active: body.active ?? true,
              ...(body.rotateSeconds !== undefined
                ? { rotateSeconds: body.rotateSeconds }
                : {}),
              ...(body.layout !== undefined ? { layout: body.layout } : {}),
              ...(body.cardLayout !== undefined
                ? { cardLayout: body.cardLayout }
                : {}),
              ...(body.slideGrid !== undefined
                ? { slideGrid: body.slideGrid }
                : {}),
              ...(body.sound !== undefined ? { sound: body.sound } : {}),
              subject,
            })
            .returning();
          if (subject === "unit")
            await writeUnitPicks(tx, inserted!.id, unitIds);
          else await writeFleetPicks(tx, inserted!.id, body.fleetIds ?? []);
          if (body.runTexts?.length)
            await writeRunTexts(tx, inserted!.id, body.runTexts);
          return inserted!;
        });
        const units = await unitPicksOf([row.id]);
        return status(
          201,
          toDevice(
            row,
            subject === "unit" ? [] : [...new Set(body.fleetIds ?? [])],
            units.get(row.id) ?? []
          )
        );
      } catch (error) {
        if (isUniqueViolation(error))
          return status(409, {
            code: "device_exists",
            message: `Perangkat ${body.id} sudah terdaftar`,
          });
        throw error;
      }
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "manage" },
      body: t.Object({
        id: t.String({ minLength: 1 }),
        name: t.String({ minLength: 1 }),
        kind: DeviceKindSchema,
        active: t.Optional(t.Boolean()),
        rotateSeconds: t.Optional(
          t.Integer({
            minimum: MIN_ROTATE_SECONDS,
            maximum: MAX_ROTATE_SECONDS,
          })
        ),
        layout: t.Optional(DisplayLayoutSchema),
        cardLayout: t.Optional(CardLayoutSchema),
        slideGrid: t.Optional(SlideGridSchema),
        sound: t.Optional(t.Boolean()),
        /** Fleet walls only; empty or absent means every fleet. */
        fleetIds: t.Optional(t.Array(t.String({ format: "uuid" }))),
        /** Absent means `fleet`. */
        subject: t.Optional(DisplaySubjectSchema),
        /** Unit walls only: at least one unit in Fleet Setting, in order. */
        unitIds: t.Optional(t.Array(t.String({ format: "uuid" }))),
        /** The wall's own texts, saved with it; empty or absent means master. */
        runTexts: t.Optional(t.Array(DeviceRunTextSchema)),
      }),
      response: {
        201: DeviceSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        409: ErrorSchema,
        422: FieldRefusalSchema,
      },
      detail: {
        summary: "Register a display device, with its running texts",
      },
    }
  )

  .patch(
    "/:id",
    async ({ params, body, permissions, status }) => {
      const denied = await refuseUnlessOwned(params.id, permissions);
      if (denied) return status(denied.status, denied.body);
      if (body.name !== undefined && !body.name.trim())
        return status(422, fieldRefusal("name", "Nama tidak boleh kosong"));

      /*
       * The support wall is fixed in everything but its dwell.
       *
       * Its name, its layout and what it shows are decided by what it is —
       * there is no version of this screen that shows something else, so the
       * fields are refused rather than quietly ignored. How long a slide holds
       * is the one honest question, because that depends on the room.
       */
      const [current] = await db
        .select()
        .from(schema.devices)
        .where(eq(schema.devices.id, params.id))
        .limit(1);
      if (!current)
        return status(404, {
          code: "device_not_found",
          message: "Perangkat tidak ditemukan",
        });

      /*
       * What the request would actually change, not what it mentions — so a
       * form that echoes unchanged values back does not count as editing
       * them (the built-in walls' lock below depends on that). The enum
       * fields are literal unions, not `t.UnionEnum`, which filled an omitted
       * field with its first member: comparing could not tell that injected
       * "slideshow" from a real one, and a rename re-laid out monitor walls.
       */
      const patch = {
        ...(body.name !== undefined && body.name.trim() !== current.name
          ? { name: body.name.trim() }
          : {}),
        ...(body.active !== undefined && body.active !== current.active
          ? { active: body.active }
          : {}),
        ...(body.rotateSeconds !== undefined &&
        body.rotateSeconds !== current.rotateSeconds
          ? { rotateSeconds: body.rotateSeconds }
          : {}),
        ...(body.layout !== undefined && body.layout !== current.layout
          ? { layout: body.layout }
          : {}),
        ...(body.cardLayout !== undefined &&
        body.cardLayout !== current.cardLayout
          ? { cardLayout: body.cardLayout }
          : {}),
        ...(body.slideGrid !== undefined && body.slideGrid !== current.slideGrid
          ? { slideGrid: body.slideGrid }
          : {}),
        ...(body.sound !== undefined && body.sound !== current.sound
          ? { sound: body.sound }
          : {}),
        ...(body.subject !== undefined && body.subject !== current.subject
          ? { subject: body.subject }
          : {}),
      };

      /*
       * The support wall is fixed in everything but its dwell.
       *
       * Its name, its layout and what it shows are decided by what it is —
       * there is no version of this screen that shows something else. Refused
       * on a real change rather than on the mention of one, so a form that
       * echoes the values back unchanged still goes through.
       */
      const locked = BUILT_IN_FLEET_DEVICE_IDS.includes(params.id);
      if (
        locked &&
        (patch.name !== undefined ||
          patch.layout !== undefined ||
          patch.subject !== undefined ||
          body.fleetIds?.length ||
          body.unitIds?.length)
      )
        return status(422, {
          code: "device_locked",
          message:
            "Layar fleet bawaan hanya bisa diubah durasi slide-nya — isinya mengikuti setting fleet",
        });

      /* What the wall becomes, judged whole. Switching what it is about
         starts its picks over; staying keeps them unless new ones are sent. */
      const subject = patch.subject ?? current.subject;
      const switched = patch.subject !== undefined;
      const unitIds =
        body.unitIds !== undefined ? [...new Set(body.unitIds)] : undefined;
      const keptUnits =
        unitIds ??
        (switched
          ? []
          : ((await unitPicksOf([current.id])).get(current.id) ?? []));
      const sendsFleets =
        !locked && subject === "fleet" && body.fleetIds !== undefined;
      const refusal =
        wallRefusal({
          kind: current.kind,
          subject,
          layout: patch.layout ?? current.layout,
          slideGrid: patch.slideGrid ?? current.slideGrid,
          builtIn: locked,
          fleetIds: body.fleetIds,
          unitCount: keptUnits.length,
          unitIdsSent: unitIds !== undefined,
        }) ??
        (subject === "unit" && unitIds
          ? await unitPickRefusal(unitIds)
          : sendsFleets
            ? await fleetPickRefusal(current.kind, body.fleetIds!)
            : null);
      if (refusal) return status(422, refusal);

      /* Every check is behind us, so the writes go together or not at all.
         The row lock serialises two edits of one screen, whose delete-then-
         insert of picks would otherwise collide on the unique index. */
      const row = await db.transaction(async (tx) => {
        await tx
          .select({ id: schema.devices.id })
          .from(schema.devices)
          .where(eq(schema.devices.id, params.id))
          .for("update");
        // Every admin edit stamps the wall, one that changes only its picks
        // or nothing at all included — it is the act that counts, not the
        // column.
        const [updated] = await tx
          .update(schema.devices)
          .set({ ...patch, ...stampedNow() })
          .where(eq(schema.devices.id, params.id))
          .returning();
        if (!updated) return null;
        if (subject === "unit") {
          if (switched) await writeFleetPicks(tx, updated.id, []);
          if (unitIds) await writeUnitPicks(tx, updated.id, unitIds);
        } else if (switched) await writeUnitPicks(tx, updated.id, []);
        // Absent leaves the picks alone; an empty array is how a screen is
        // handed back to every fleet. The two are deliberately different.
        if (sendsFleets) await writeFleetPicks(tx, updated.id, body.fleetIds!);
        // Same rule for the texts: absent keeps them, `[]` returns the wall to
        // the master list.
        if (body.runTexts) await writeRunTexts(tx, updated.id, body.runTexts);
        return updated;
      });
      // The update targeted a row that was read a moment ago, so it exists —
      // the branch above is the only one the compiler cannot see that through.
      if (!row)
        return status(404, {
          code: "device_not_found",
          message: "Perangkat tidak ditemukan",
        });
      // Revocation is one toggle: the cached principal drops and the next
      // request from the TV is refused.
      await invalidateDevice(params.id);
      const [picks, units] = await Promise.all([
        fleetPicksOf([row.id]),
        unitPicksOf([row.id]),
      ]);
      return toDevice(row, picks.get(row.id) ?? [], units.get(row.id) ?? []);
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "manage" },
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        active: t.Optional(t.Boolean()),
        rotateSeconds: t.Optional(
          t.Integer({
            minimum: MIN_ROTATE_SECONDS,
            maximum: MAX_ROTATE_SECONDS,
          })
        ),
        layout: t.Optional(DisplayLayoutSchema),
        cardLayout: t.Optional(CardLayoutSchema),
        slideGrid: t.Optional(SlideGridSchema),
        sound: t.Optional(t.Boolean()),
        fleetIds: t.Optional(t.Array(t.String({ format: "uuid" }))),
        subject: t.Optional(DisplaySubjectSchema),
        /** Absent keeps a unit wall's picks; present replaces them. */
        unitIds: t.Optional(t.Array(t.String({ format: "uuid" }))),
        /** Absent keeps the texts; present replaces them, `[]` is master. */
        runTexts: t.Optional(t.Array(DeviceRunTextSchema)),
      }),
      response: {
        200: DeviceSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: FieldRefusalSchema,
      },
      detail: {
        summary: "Edit a device: name, state, rotation, fleets, texts",
      },
    }
  )

  .delete(
    "/:id",
    async ({ params, permissions, status }) => {
      const denied = await refuseUnlessOwned(params.id, permissions);
      if (denied) return status(denied.status, denied.body);
      /* The yard always has support units, so a screen for them is part of the
         product rather than something somebody set up and may undo. Deleting
         it would only mean the next list call created it again. */
      if (BUILT_IN_FLEET_DEVICE_IDS.includes(params.id))
        return status(422, {
          code: "device_locked",
          message: "Layar fleet bawaan tidak bisa dihapus",
        });
      const [row] = await db
        .delete(schema.devices)
        .where(eq(schema.devices.id, params.id))
        .returning({ id: schema.devices.id });
      if (!row)
        return status(404, {
          code: "device_not_found",
          message: "Perangkat tidak ditemukan",
        });
      await invalidateDevice(params.id);
      return { ok: true };
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "manage" },
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Remove a display device" },
    }
  )

  .post(
    "/:id/pairing",
    async ({ params, permissions, request, status }) => {
      const [row] = await db
        .select()
        .from(schema.devices)
        .where(eq(schema.devices.id, params.id))
        .limit(1);
      if (!row)
        return status(404, {
          code: "device_not_found",
          message: "Perangkat tidak ditemukan",
        });
      if (!mayTouch(permissions, row.kind, "manage"))
        return status(403, {
          code: "forbidden",
          message: "Tidak punya akses ke layar tersebut",
        });

      const token = crypto.randomUUID();
      // The token lives only in Redis, so an unused link expires on its own and
      // a used one cannot be replayed.
      await redis.set(pairingKey(token), row.id, "EX", PAIRING_TTL_SECONDS);
      // Issuing the link is an admin's act on the wall, so it moves up.
      await db
        .update(schema.devices)
        .set(stampedNow())
        .where(eq(schema.devices.id, row.id));

      const origin = new URL(request.url).origin;
      return {
        url: `${origin}/v1/devices/pair/${token}`,
        expiresInSeconds: PAIRING_TTL_SECONDS,
      };
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "manage" },
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: {
        200: t.Object({
          url: t.String(),
          expiresInSeconds: t.Integer(),
        }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "Mint a single-use, 15-minute pairing link" },
    }
  );

/**
 * What a display is to show (design D8).
 *
 * A device with any texts of its own shows those; a device with none shows the
 * active master list. The rule is on *having rows* rather than on a flag, which
 * is why `device_run_texts` carries no `active` column — deactivating the last
 * row and deleting it would otherwise mean two different things that look the
 * same from here.
 */
/**
 * The next sound cue, read from the timeline the same way for every screen.
 *
 * The rule itself is pure (`sound-cue.ts`); this only fetches the stages. The
 * cue names an instant rather than "play now", so a browser holding a
 * minute-old response still plays on the second: it schedules against the time
 * left between `servedAt` and `playAt`.
 */
async function dueSoundCue() {
  const stages = await db
    .select({
      id: schema.timelineStages.id,
      name: schema.timelineStages.name,
      at: schema.timelineStages.at,
      soundId: schema.timelineStages.soundId,
      soundOffsetMinutes: schema.timelineStages.soundOffsetMinutes,
      active: schema.timelineStages.active,
    })
    .from(schema.timelineStages)
    .where(isNotNull(schema.timelineStages.soundId));
  const cue = nextSoundCue(
    stages.map((s) => ({ ...s, at: s.at.slice(0, 5) })),
    new Date()
  );
  return cue ? { ...cue, playAt: cue.playAt.toISOString() } : null;
}

export async function effectiveRunTexts(
  deviceId: string | null
): Promise<{ text: string; color: RunTextColor }[]> {
  if (deviceId) {
    const own = await db
      .select({
        text: schema.deviceRunTexts.text,
        color: schema.deviceRunTexts.color,
      })
      .from(schema.deviceRunTexts)
      .where(eq(schema.deviceRunTexts.deviceId, deviceId))
      .orderBy(asc(schema.deviceRunTexts.ord));
    if (own.length)
      return own.map((r) => ({ text: r.text, color: r.color as RunTextColor }));
  }

  const master = await db
    .select({
      text: schema.runTexts.text,
      color: schema.runTexts.color,
      kind: schema.runTexts.kind,
    })
    .from(schema.runTexts)
    .where(eq(schema.runTexts.active, true))
    .orderBy(asc(schema.runTexts.createdAt));

  /*
   * The hazardous places arrive as one sentence, not as eight.
   *
   * They are stored one place a row because that is how an administrator adds
   * and removes them, and how the ticket prints them. On a ticker eight rows
   * would scroll past as eight separate announcements, each too short to read
   * and none of them naming what they are — so they are joined here into the
   * sentence the slip prints under its own heading.
   *
   * Colour comes from the first of them: they are one line now, and a line has
   * one colour. Their position in the run is the first one's too, so a hazard
   * added last does not jump the announcement that was already there.
   */
  const hazards = master.filter((r) => r.kind === "hazard");
  const sentence = hazardSentence(
    hazards
      .map((r) => r.text.trim())
      .filter(Boolean)
      .slice(0, MAX_HAZARDS)
  );

  const out: { text: string; color: RunTextColor }[] = [];
  let spent = false;
  for (const row of master) {
    if (row.kind !== "hazard") {
      out.push({ text: row.text, color: row.color as RunTextColor });
      continue;
    }
    if (spent || !sentence) continue;
    spent = true;
    out.push({ text: sentence, color: row.color as RunTextColor });
  }
  return out;
}

/**
 * The display data a paired TV polls. Reading it *is* the heartbeat — a device
 * that has data has, by definition, just asked for it, so there is no separate
 * ping to forget to send.
 *
 * `allowDevice` widens this to device sessions; the macro still refuses them on
 * any mutating method, and on every route that does not carry the flag.
 */
export const displayRoutes = new Elysia({
  prefix: "/display",
  tags: ["display"],
})
  .use(requireAuth)
  .get(
    "/:kind",
    async ({ params, principal, status }) => {
      if (principal.kind === "device" && principal.deviceKind !== params.kind)
        return status(403, {
          code: "forbidden",
          message: "Perangkat ini bukan untuk layar tersebut",
        });

      if (principal.kind === "device") {
        await db
          .update(schema.devices)
          .set({ lastSeenAt: new Date() })
          .where(eq(schema.devices.id, principal.id));
      }

      /* Sound is per screen and off by default: several walls in one muster
         room would play the same warning a beat apart. A person previewing a
         kiosk in a browser is given the cue too, so the feature can be seen
         without pairing a television. */
      const plays =
        principal.kind !== "device" ||
        (await db
          .select({ sound: schema.devices.sound })
          .from(schema.devices)
          .where(eq(schema.devices.id, principal.id))
          .limit(1)
          .then(([row]) => !!row?.sound));

      return {
        kind: params.kind,
        device: principal.kind === "device" ? principal.id : null,
        servedAt: new Date().toISOString(),
        runTexts: await effectiveRunTexts(
          principal.kind === "device" ? principal.id : null
        ),
        cue: plays ? await dueSoundCue() : null,
      };
    },
    {
      auth: { menu: DISPLAY_MENUS, mode: "view", allowDevice: true },
      params: t.Object({ kind: DeviceKindSchema }),
      response: {
        200: DisplayContentSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "Display data for a kiosk; records the heartbeat" },
    }
  );
