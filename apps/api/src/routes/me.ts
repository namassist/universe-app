/**
 * The signed-in person's own muster, for the mobile app (docs/prd.md, Mobile
 * app → User).
 *
 * Every answer is about the caller's own NIK, read from the account, never
 * from the request, so the `self` macro needs no menu.
 *
 * FTW and attendance history are here too, as the same rows the web lists
 * build, narrowed to that NIK. The lists narrow by the caller's *scope*, which
 * is only one person for a `self` role: an account that sees a department or
 * the whole site would download all of it, up to two months, over a phone's
 * data, to show one person (mobile team, 2026-11-22).
 */

import { and, asc, desc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { Elysia, file as elysiaFile, t } from "elysia";
import {
  PERSON_NOTIFICATION_KINDS,
  PUSH_PLATFORMS,
  SEAT_REMOVED_CAUSES,
  SHIFT_KINDS,
  UNIT_STATUSES,
} from "@universe/contracts";

import { requireSelf } from "../plugins/auth";
import { currentShift } from "../current-shift";
import { db, isUniqueViolation, schema } from "../db/index";
import { myShift } from "../modules/mobile/service";
import { NOT_ALLOCATED_REASONS } from "../not-allocated";
import { attendanceRows, ftwListRows, lastSyncedAt } from "./ingest-sync";
import { myNotifications } from "../person-notify";
import {
  checkPhotoFile,
  pendingFileOf,
  replacePending,
  submissionOf,
} from "../photo-submissions";
import { registerDevice, unregisterDevice } from "../push/devices";
import { localDate } from "../scheduler";
import { shiftGates } from "../stage-time";
import {
  deletePhoto,
  MAX_PHOTO_BYTES,
  photoMimeType,
  photoPath,
  writePhoto,
} from "../libs/storage";
import {
  AttendanceListSchema,
  ErrorSchema,
  FtwListSchema,
  ShiftGatesSchema,
  UnitKindSchema,
} from "../libs/schemas";

const noEmployee = {
  code: "no_employee",
  message: "Akun ini tidak terhubung ke data karyawan",
};

/** As the FTW and attendance lists bound theirs. */
const MAX_RANGE_DAYS = 62;
const invalidRange = {
  code: "invalid_range",
  message: `Rentang tanggal terbalik atau lebih dari ${MAX_RANGE_DAYS} hari`,
};
/** NaN for a date that does not parse, which the guard below refuses. */
const rangeDays = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
    (24 * 60 * 60 * 1000) +
  1;
const SHIFT_ORDER = { day: 0, night: 1 } as const;

const RangeQuerySchema = t.Object({
  from: t.String({ format: "date" }),
  to: t.String({ format: "date" }),
});

/**
 * The one-person scope the history lists take: the reading's NIK and the
 * register's, both pinned to the caller's own. The register side is what
 * brings in the shifts they were rostered for and filed nothing.
 */
const onlyMe = (
  nik: string,
  readingNik: typeof schema.ftwReadings.nik | typeof schema.fingerReadings.nik
) => ({
  readings: eq(readingNik, nik),
  register: eq(schema.employees.nik, nik),
});

const SeatSchema = t.Object({
  unit: t.String(),
  area: t.Nullable(t.String()),
  bus: t.Nullable(t.String()),
  fleet: t.Nullable(t.String()),
});

export const MyShiftSchema = t.Object({
  date: t.String(),
  shift: t.UnionEnum(SHIFT_KINDS),
  roster: t.Nullable(t.String()),
  phase: t.UnionEnum(["plan", "board"]),
  status: t.UnionEnum(["holder", "spare", "off", "not-allocated"]),
  reason: t.Nullable(
    t.UnionEnum([
      /* Only with `not-allocated`: which half of "allocatable" fails. */
      ...NOT_ALLOCATED_REASONS,
      "breakdown",
      "not-in-fleet",
      "ineligible",
      "partner-rostered",
      "no-plan-seat",
      "awaiting-second-finger",
      "not-seated",
    ])
  ),
  refusal: t.Nullable(t.String()),
  planUnit: t.Nullable(t.String()),
  seat: t.Nullable(
    t.Composite([
      SeatSchema,
      t.Object({
        /** Null for the plan's seat, which nobody has placed yet. */
        source: t.Nullable(t.UnionEnum(["plan", "spare", "manual"])),
        /** ISO instant of the hand placement that stands, for `manual`. */
        placedAt: t.Nullable(t.String()),
        /** The unit's class from master data, as on the board display. */
        className: t.Nullable(t.String()),
        /** The unit's type from master data (`REAR DUMP TRUCK`). */
        typeName: t.Nullable(t.String()),
        /**
         * How to draw the unit: its type's kind, set by an admin on Master →
         * Jenis Unit. An app should expect values added later.
         */
        unitKind: t.Nullable(UnitKindSchema),
        brandName: t.Nullable(t.String()),
        modelName: t.Nullable(t.String()),
      }),
    ])
  ),
  /** ISO instant the board was last built, null before there is one. */
  boardAt: t.Nullable(t.String()),
  /**
   * The seat the person was told of and has since lost, once they have been
   * told. Null for none.
   */
  withdrawn: t.Nullable(
    t.Object({
      unit: t.String(),
      /** ISO instant the seat went. */
      at: t.String(),
      /** Null for a notice written before the cause was recorded. */
      cause: t.Nullable(t.UnionEnum(SEAT_REMOVED_CAUSES)),
      /** ISO instant the last slip naming the unit printed. */
      slipPrintedAt: t.Nullable(t.String()),
      /**
       * The unit's last status change in the day before the seat went. It
       * explains the loss only when `cause` is `regenerated`.
       */
      unitStatus: t.Nullable(
        t.Object({ status: t.UnionEnum(UNIT_STATUSES), at: t.String() })
      ),
    })
  ),
  ftw: t.Nullable(
    t.Object({
      verdict: t.Nullable(
        t.UnionEnum([
          "pass",
          "fail",
          "late",
          "missing",
          "unreadable",
          "not-required",
        ])
      ),
      sentAt: t.Nullable(t.String()),
      sleepMinutes: t.Nullable(t.Integer()),
      category: t.Nullable(t.String()),
    })
  ),
  checkInAt: t.Nullable(t.String()),
  /** "HH:MM" per gate of that shift, null where the timeline has none. */
  gates: ShiftGatesSchema,
});

const PersonNotificationSchema = t.Object({
  id: t.String(),
  kind: t.UnionEnum(PERSON_NOTIFICATION_KINDS),
  /** The muster's date, or for a notice of no shift the day it was written. */
  date: t.String(),
  /** Null for a notice about no one shift: a PLAN change, a SIMPER, a roster. */
  shift: t.Nullable(t.UnionEnum(SHIFT_KINDS)),
  /** The kind's own facts (`@universe/contracts`); the app words them. */
  params: t.Record(t.String(), t.Unknown()),
  availableAt: t.String(),
  readAt: t.Nullable(t.String()),
});

const notFound = {
  code: "not_found",
  message: "Notifikasi tidak ditemukan",
};

/** The caller's own rows that have come due: what read marks may touch. */
async function ownVisibleIds(nik: string, now: Date, id?: string) {
  const rows = await db
    .select({ id: schema.personNotifications.id })
    .from(schema.personNotifications)
    .innerJoin(
      schema.employees,
      eq(schema.employees.id, schema.personNotifications.employeeId)
    )
    .where(
      and(
        eq(schema.employees.nik, nik),
        lte(schema.personNotifications.availableAt, now),
        ...(id ? [eq(schema.personNotifications.id, id)] : [])
      )
    );
  return rows.map((r) => r.id);
}

const PastSeatSchema = t.Object({
  date: t.String(),
  shift: t.UnionEnum(SHIFT_KINDS),
  unit: t.String(),
  area: t.Nullable(t.String()),
  bus: t.Nullable(t.String()),
  fleet: t.Nullable(t.String()),
  source: t.UnionEnum(["plan", "spare", "manual"]),
});

/**
 * Who the caller is in the register, for the Profil screen: their place in
 * the company, and their SIMPER — the card, and the codes on it that say
 * which units they may be paired with (their unit versatility).
 *
 * One expiry for the whole card: the register keeps `simper_exp` per person,
 * not per code, and eligibility reads it that way ("holds the unit's SIMPER
 * code, unexpired"). Empty card fields are null rather than "", so the app
 * tests one thing.
 */
export const MyProfileSchema = t.Object({
  nik: t.String(),
  name: t.String(),
  department: t.String(),
  position: t.String(),
  company: t.String(),
  simperNo: t.Nullable(t.String()),
  simperTypeName: t.Nullable(t.String()),
  simperExp: t.Nullable(
    t.String({
      description:
        "The SIMPER card's expiry, `YYYY-MM-DD`. One date for the whole card: every code in `skills` lapses with it.",
    })
  ),
  photoUrl: t.Nullable(
    t.String({
      description:
        "Where to fetch my photo from, relative to the API origin (`GET /v1/me/photo`, with the same `Authorization: Bearer` as every other call); null when none is on file. The `v` query changes when the photo does.",
    })
  ),
  photoSubmission: t.Nullable(
    t.Object(
      {
        status: t.UnionEnum(["pending", "rejected"]),
        rejectReason: t.Nullable(t.String()),
        submittedAt: t.String(),
      },
      {
        description:
          "The photo I sent from the phone that an admin has not accepted: `pending` while it waits for review, `rejected` with the admin's reason until I send another. The official photo (`photoUrl`) does not change until it is approved. Null when nothing is waiting or refused.",
      }
    )
  ),
  skills: t.Array(
    t.Object({ id: t.String(), name: t.String(), description: t.String() }),
    {
      description:
        'The SIMPER codes held, sorted by name: the units this person may be paired with. `description` is the catalogue\'s own, "" when it has none.',
    }
  ),
});

async function myProfile(nik: string) {
  const [person] = await db
    .select({
      id: schema.employees.id,
      nik: schema.employees.nik,
      name: schema.employees.name,
      department: schema.departments.name,
      position: schema.positions.name,
      company: schema.companies.name,
      simperNo: schema.employees.simperNo,
      simperTypeName: schema.simperTypes.name,
      simperExp: schema.employees.simperExp,
      photoFile: schema.employees.photoFileName,
    })
    .from(schema.employees)
    .innerJoin(
      schema.departments,
      eq(schema.departments.id, schema.employees.departmentId)
    )
    .innerJoin(
      schema.positions,
      eq(schema.positions.id, schema.employees.positionId)
    )
    .innerJoin(
      schema.companies,
      eq(schema.companies.id, schema.employees.companyId)
    )
    .leftJoin(
      schema.simperTypes,
      eq(schema.simperTypes.id, schema.employees.simperTypeId)
    )
    .where(eq(schema.employees.nik, nik))
    .limit(1);
  if (!person) return null;
  const skills = await db
    .select({
      id: schema.simperCodes.id,
      name: schema.simperCodes.name,
      description: schema.simperCodes.description,
    })
    .from(schema.employeeSkills)
    .innerJoin(
      schema.simperCodes,
      eq(schema.simperCodes.id, schema.employeeSkills.simperCodeId)
    )
    .where(eq(schema.employeeSkills.employeeId, person.id))
    .orderBy(asc(schema.simperCodes.name));
  return {
    nik: person.nik,
    name: person.name,
    department: person.department,
    position: person.position,
    company: person.company,
    simperNo: person.simperNo || null,
    simperTypeName: person.simperTypeName,
    simperExp: person.simperExp,
    photoUrl: person.photoFile
      ? `/v1/me/photo?v=${encodeURIComponent(person.photoFile)}`
      : null,
    photoSubmission: await submissionOf(person.id),
    skills,
  };
}

const photoNotFound = {
  code: "photo_not_found",
  message: "Foto tidak ditemukan",
};

export const meRoutes = new Elysia({ prefix: "/me", tags: ["me"] })
  .use(requireSelf)

  .get(
    "/shift",
    async ({ principal, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      return { shift: await myShift(principal.nik, new Date()) };
    },
    {
      self: true,
      response: {
        /* Null when the timeline cannot say which shift is running, the
           case in which the walls refuse to guess too. */
        200: t.Object({ shift: t.Nullable(MyShiftSchema) }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: {
        summary: "My coming shift: holder or spare, why, and my FTW and tap",
      },
    }
  )

  .get(
    "/profile",
    async ({ principal, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const profile = await myProfile(principal.nik);
      return profile ?? status(404, noEmployee);
    },
    {
      self: true,
      response: {
        200: MyProfileSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: {
        summary:
          "Who I am in the register: department, position, company, SIMPER card and codes. No menu needed",
      },
    }
  )

  /**
   * My own face, for the Profil header. Always the principal's own NIK — there
   * is no parameter to widen it, and a `nik` in the query is never read.
   */
  .get(
    "/photo",
    async ({ principal, set, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const [person] = await db
        .select({ photoFile: schema.employees.photoFileName })
        .from(schema.employees)
        .where(eq(schema.employees.nik, principal.nik))
        .limit(1);
      if (!person?.photoFile) return status(404, photoNotFound);

      const path = photoPath(person.photoFile);
      // The row can outlive the file (design D8) — a 404 the app falls back
      // from, not a 500.
      if (!(await Bun.file(path).exists())) return status(404, photoNotFound);
      set.headers["content-type"] = photoMimeType(person.photoFile);
      return elysiaFile(path);
    },
    {
      self: true,
      response: {
        200: t.File({
          description: "The photo, as stored (JPEG, PNG or WebP)",
        }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "My own photo" },
    }
  )

  /**
   * My own photo, sent from the phone. It waits for an admin: nothing here
   * touches `photo_file_name`, so no wall or card shows it until approved.
   * Always the principal's own NIK, never a parameter.
   */
  .post(
    "/photo",
    async ({ principal, body, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const [person] = await db
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.nik, principal.nik))
        .limit(1);
      if (!person) return status(404, noEmployee);

      const checked = await checkPhotoFile(body.file);
      if ("refusal" in checked) return status(422, checked.refusal);

      await writePhoto(checked.fileName, checked.bytes);
      try {
        await replacePending(person.id, checked.fileName);
      } catch (error) {
        // Nothing points at the file just written, so it would sit on disk
        // forever.
        await deletePhoto(checked.fileName);
        if (isUniqueViolation(error))
          return status(409, {
            code: "photo_submission_busy",
            message: "Foto sedang diproses, coba lagi sebentar",
          });
        throw error;
      }
      return { photoSubmission: await submissionOf(person.id) };
    },
    {
      self: true,
      body: t.Object({ file: t.File({ maxSize: MAX_PHOTO_BYTES }) }),
      response: {
        200: t.Object({
          photoSubmission: MyProfileSchema.properties.photoSubmission,
        }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary:
          "Send my profile photo for an admin to verify; the official photo stays until it is approved",
      },
    }
  )

  /** The photo I sent that is still waiting, so the app can show it as such. */
  .get(
    "/photo/submission",
    async ({ principal, set, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const [person] = await db
        .select({ id: schema.employees.id })
        .from(schema.employees)
        .where(eq(schema.employees.nik, principal.nik))
        .limit(1);
      if (!person) return status(404, noEmployee);
      const fileName = await pendingFileOf(person.id);
      if (!fileName) return status(404, photoNotFound);

      const path = photoPath(fileName);
      if (!(await Bun.file(path).exists())) return status(404, photoNotFound);
      set.headers["content-type"] = photoMimeType(fileName);
      set.headers["x-content-type-options"] = "nosniff";
      return elysiaFile(path);
    },
    {
      self: true,
      response: {
        200: t.File({
          description: "The photo waiting for review (JPEG, PNG or WebP)",
        }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "The photo I sent that is waiting for review" },
    }
  )

  .get(
    "/seats",
    async ({ principal, query, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const span = rangeDays(query.from, query.to);
      if (!(span >= 1 && span <= MAX_RANGE_DAYS))
        return status(422, invalidRange);

      const rows = await db
        .select({
          date: schema.fleetActualDocuments.date,
          shift: schema.fleetActualDocuments.shift,
          unit: schema.units.code,
          area: schema.fleetActualSlots.workArea,
          bus: schema.fleetActualSlots.transportCode,
          fleet: schema.fleetActualFleets.leaderCode,
          source: schema.fleetActualSlots.source,
        })
        .from(schema.fleetActualSlots)
        .innerJoin(
          schema.fleetActualDocuments,
          eq(schema.fleetActualDocuments.id, schema.fleetActualSlots.documentId)
        )
        .innerJoin(
          schema.employees,
          eq(schema.employees.id, schema.fleetActualSlots.employeeId)
        )
        .innerJoin(
          schema.units,
          eq(schema.units.id, schema.fleetActualSlots.unitId)
        )
        .leftJoin(
          schema.fleetActualFleets,
          eq(schema.fleetActualFleets.id, schema.fleetActualSlots.boardFleetId)
        )
        .where(
          and(
            eq(schema.employees.nik, principal.nik),
            gte(schema.fleetActualDocuments.date, query.from),
            lte(schema.fleetActualDocuments.date, query.to)
          )
        )
        .orderBy(
          desc(schema.fleetActualDocuments.date),
          desc(schema.fleetActualDocuments.shift)
        );

      /* Only shifts strictly before the running one. The running shift and
         anything after it are `/me/shift`'s to tell, held back until the
         second finger as the slip is; a board built early for a coming shift
         would otherwise hand a spare their unit here (security review,
         2026-10-17). With no running shift to measure from, before today. */
      const now = new Date();
      const running = currentShift(now, await shiftGates()) ?? {
        date: localDate(now),
        shift: "day" as const,
      };
      const past = (r: { date: string; shift: "day" | "night" }) =>
        r.date < running.date ||
        (r.date === running.date &&
          SHIFT_ORDER[r.shift] < SHIFT_ORDER[running.shift]);
      return {
        seats: rows.filter(past).map((r) => ({
          date: r.date,
          shift: r.shift,
          unit: r.unit,
          area: r.area ?? null,
          bus: r.bus ?? null,
          fleet: r.fleet ?? null,
          source: r.source ?? "manual",
        })),
      };
    },
    {
      self: true,
      query: RangeQuerySchema,
      response: {
        200: t.Object({ seats: t.Array(PastSeatSchema) }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "The units I held on past boards" },
    }
  )

  .get(
    "/fit-to-work",
    async ({ principal, query, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const span = rangeDays(query.from, query.to);
      if (!(span >= 1 && span <= MAX_RANGE_DAYS))
        return status(422, invalidRange);
      return {
        rows: await ftwListRows(
          query.from,
          query.to,
          onlyMe(principal.nik, schema.ftwReadings.nik)
        ),
        lastSyncedAt: await lastSyncedAt(schema.ftwReadings),
      };
    },
    {
      self: true,
      query: RangeQuerySchema,
      response: {
        200: FtwListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary:
          "My FTW uploads, and the shifts I owed one for, over a range. No menu needed",
      },
    }
  )

  .get(
    "/attendance",
    async ({ principal, query, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const span = rangeDays(query.from, query.to);
      if (!(span >= 1 && span <= MAX_RANGE_DAYS))
        return status(422, invalidRange);
      return {
        rows: await attendanceRows(
          query.from,
          query.to,
          onlyMe(principal.nik, schema.fingerReadings.nik)
        ),
        lastSyncedAt: await lastSyncedAt(schema.fingerReadings),
      };
    },
    {
      self: true,
      query: RangeQuerySchema,
      response: {
        200: AttendanceListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary:
          "My first taps, and the rostered shifts I never tapped for, over a range. No menu needed",
      },
    }
  )

  .get(
    "/notifications",
    async ({ principal, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const { items, unread } = await myNotifications(
        principal.nik,
        new Date()
      );
      return {
        items: items.map((i) => ({
          ...i,
          params: i.params as Record<string, unknown>,
          availableAt: i.availableAt.toISOString(),
          readAt: i.readAt ? i.readAt.toISOString() : null,
        })),
        unread,
      };
    },
    {
      self: true,
      response: {
        200: t.Object({
          items: t.Array(PersonNotificationSchema),
          unread: t.Integer(),
        }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "My own notifications that have come due" },
    }
  )

  .post(
    "/notifications/:id/read",
    async ({ params, principal, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      /* Somebody else's, or one not yet due, is the same 404 as none: which
         of those it is is not the caller's business. */
      const [id] = await ownVisibleIds(principal.nik, new Date(), params.id);
      if (!id) return status(404, notFound);
      await db
        .update(schema.personNotifications)
        .set({ readAt: new Date() })
        .where(
          and(
            eq(schema.personNotifications.id, id),
            isNull(schema.personNotifications.readAt)
          )
        );
      return { ok: true };
    },
    {
      self: true,
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "Mark one of my notifications read" },
    }
  )

  .post(
    "/notifications/read-all",
    async ({ principal, status }) => {
      if (principal.kind !== "user" || !principal.nik)
        return status(404, noEmployee);
      const ids = await ownVisibleIds(principal.nik, new Date());
      if (ids.length)
        await db
          .update(schema.personNotifications)
          .set({ readAt: new Date() })
          .where(
            and(
              inArray(schema.personNotifications.id, ids),
              isNull(schema.personNotifications.readAt)
            )
          );
      return { ok: true };
    },
    {
      self: true,
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "Mark all my due notifications read" },
    }
  )

  /*
   * The phone asking for pushes. Any person may: an account with no NIK
   * simply never has a seat to be told about.
   */
  .post(
    "/push-devices",
    async ({ body, principal, sessionId, status }) => {
      if (principal.kind !== "user") return status(404, noEmployee);
      await registerDevice({
        userId: principal.id,
        sessionId,
        token: body.token,
        platform: body.platform,
      });
      return { ok: true };
    },
    {
      self: true,
      body: t.Object({
        /** FCM's registration token, on iOS too: FCM forwards to APNs. */
        token: t.String({ minLength: 1, maxLength: 4096 }),
        platform: t.UnionEnum(PUSH_PLATFORMS),
      }),
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "Receive pushes on this phone" },
    }
  )

  .delete(
    "/push-devices",
    async ({ body, principal, status }) => {
      if (principal.kind !== "user") return status(404, noEmployee);
      await unregisterDevice(principal.id, body.token);
      return { ok: true };
    },
    {
      self: true,
      body: t.Object({
        token: t.String({ minLength: 1, maxLength: 4096 }),
      }),
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "Stop pushes to this phone" },
    }
  );
