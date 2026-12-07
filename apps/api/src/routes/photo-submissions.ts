/**
 * An admin's side of the profile photos employees send from the phone
 * (docs/plans/employee-self-photo-upload.md).
 *
 * The queue, the file under review, and the two decisions. All of it needs
 * `employees` + `manage` and is narrowed to the caller's scope the way an
 * employee edit is: a person outside it is a 404, so the register cannot be
 * enumerated one NIK at a time. Approval is the only thing that writes
 * `employees.photo_file_name` from a submission, which is what keeps an
 * unchecked photo off the walls, the ID card and the integration API.
 */

import { and, asc, count, desc, eq, ne } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  PHOTO_REJECT_REASON_MAX,
  PHOTO_SUBMISSION_STATUSES,
} from "@universe/contracts";

import { requireAuth } from "../auth/macro";
import { scopeWhere } from "../auth/scope";
import { db, schema } from "../db";
import { announcePhotoDecision } from "../notices/photo-decided";
import { removeQuietly } from "../photo-submissions";
import { photoMimeType, photoPath } from "../storage";
import { ErrorSchema } from "./schemas";

const emp = schema.employees;
const sub = schema.employeePhotoSubmissions;

/** Bounds the queue's page: the pending list is worked down, not browsed. */
const QUEUE_LIMIT = 200;

const ownPhoto = {
  code: "cannot_review_own_photo",
  message: "Foto sendiri harus diperiksa admin lain",
};

const notFound = {
  code: "photo_submission_not_found",
  message: "Tidak ada foto yang menunggu verifikasi",
};

/** The pending submission of `nik`, if the caller may act on that person. */
async function pendingOfNik(
  nik: string,
  principal: Parameters<typeof scopeWhere>[0]
) {
  const [row] = await db
    .select({
      id: sub.id,
      employeeId: emp.id,
      fileName: sub.fileName,
      official: emp.photoFileName,
    })
    .from(sub)
    .innerJoin(emp, eq(emp.id, sub.employeeId))
    .where(
      and(
        eq(emp.nik, nik),
        eq(sub.status, "pending"),
        await scopeWhere(principal, { dept: emp.departmentId, self: emp.nik })
      )
    )
    .limit(1);
  return row ?? null;
}

const forbidden = { code: "forbidden", message: "Akses ditolak" };

const DecisionSchema = t.Object({
  nik: t.String(),
  status: t.UnionEnum(["approved", "rejected"]),
});

const QueueItemSchema = t.Object({
  nik: t.String(),
  name: t.String(),
  departmentName: t.String(),
  positionName: t.String(),
  status: t.UnionEnum(PHOTO_SUBMISSION_STATUSES),
  submittedAt: t.String(),
  rejectReason: t.Nullable(t.String()),
  hasOfficialPhoto: t.Boolean({
    description: "Whether there is a photo on file to compare against.",
  }),
});

export const photoSubmissionRoutes = new Elysia({
  prefix: "/employees",
  tags: ["employees"],
})
  .use(requireAuth)

  .get(
    "/photo-submissions",
    async ({ query, principal }) => {
      const status = query.status ?? "pending";
      const where = and(
        eq(sub.status, status),
        // Never one's own: somebody else has to look at it.
        principal.kind === "user" && principal.nik
          ? ne(emp.nik, principal.nik)
          : undefined,
        await scopeWhere(principal, { dept: emp.departmentId, self: emp.nik })
      );
      const [items, [total]] = await Promise.all([
        db
          .select({
            nik: emp.nik,
            name: emp.name,
            departmentName: schema.departments.name,
            positionName: schema.positions.name,
            status: sub.status,
            submittedAt: sub.submittedAt,
            rejectReason: sub.rejectReason,
            official: emp.photoFileName,
          })
          .from(sub)
          .innerJoin(emp, eq(emp.id, sub.employeeId))
          .innerJoin(
            schema.departments,
            eq(schema.departments.id, emp.departmentId)
          )
          .innerJoin(schema.positions, eq(schema.positions.id, emp.positionId))
          .where(where)
          // The waiting queue is worked oldest first, so whoever has waited
          // longest is answered first; the history reads newest first, or the
          // cap would show the oldest rows and never the recent ones.
          .orderBy(
            status === "pending" ? asc(sub.submittedAt) : desc(sub.submittedAt)
          )
          .limit(QUEUE_LIMIT),
        db
          .select({ n: count() })
          .from(sub)
          .innerJoin(emp, eq(emp.id, sub.employeeId))
          .where(where),
      ]);
      return {
        total: total?.n ?? 0,
        items: items.map(({ official, submittedAt, ...row }) => ({
          ...row,
          submittedAt: submittedAt.toISOString(),
          hasOfficialPhoto: official !== null,
        })),
      };
    },
    {
      auth: { menu: "employees", mode: "manage" },
      query: t.Object({
        status: t.Optional(t.UnionEnum(PHOTO_SUBMISSION_STATUSES)),
      }),
      response: {
        200: t.Object({ total: t.Number(), items: t.Array(QueueItemSchema) }),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary:
          "Photos employees sent that wait for verification (oldest first), with the count for a badge",
      },
    }
  )

  /** Streamed like the official photo: the bytes never pass through the heap. */
  .get(
    "/:nik/photo/submission",
    async ({ params, principal, status }) => {
      const pending = await pendingOfNik(params.nik, principal);
      if (!pending) return status(404, notFound);
      const file = Bun.file(photoPath(pending.fileName));
      if (!(await file.exists())) return status(404, notFound);
      return new Response(file, {
        headers: {
          "content-type": photoMimeType(pending.fileName),
          "x-content-type-options": "nosniff",
        },
      });
    },
    {
      auth: { menu: "employees", mode: "manage" },
      params: t.Object({ nik: t.String({ minLength: 1 }) }),
      response: { 401: ErrorSchema, 403: ErrorSchema, 404: ErrorSchema },
      detail: { summary: "The photo waiting for verification" },
    }
  )

  .post(
    "/:nik/photo/submission/approve",
    async ({ params, principal, status }) => {
      if (principal.kind !== "user") return status(403, forbidden);
      if (principal.nik === params.nik) return status(403, ownPhoto);
      const pending = await pendingOfNik(params.nik, principal);
      if (!pending) return status(404, notFound);
      if (!(await Bun.file(photoPath(pending.fileName)).exists()))
        return status(409, {
          code: "photo_file_missing",
          message: "Berkas foto hilang, minta karyawan mengunggah ulang",
        });

      const now = new Date();
      // Guarded by `status = 'pending'`: a second admin approving the same
      // photo at the same moment finds it already decided. The official photo
      // is read under a row lock, so one an admin put on the person a moment
      // ago is the one that gets deleted, not a name read before it.
      const decided = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(sub)
          .set({
            status: "approved",
            reviewedBy: principal.id,
            reviewedAt: now,
          })
          .where(and(eq(sub.id, pending.id), eq(sub.status, "pending")))
          .returning({ id: sub.id });
        if (!row) return null;
        const [current] = await tx
          .select({ photoFileName: emp.photoFileName })
          .from(emp)
          .where(eq(emp.id, pending.employeeId))
          .for("update");
        await tx
          .update(emp)
          .set({ photoFileName: pending.fileName, updatedAt: now })
          .where(eq(emp.id, pending.employeeId));
        return { replaced: current?.photoFileName ?? null };
      });
      if (!decided) return status(404, notFound);

      // The old file goes only once the row points at the new one.
      if (decided.replaced && decided.replaced !== pending.fileName)
        await removeQuietly(decided.replaced);
      await announcePhotoDecision(pending.employeeId, pending.id, {
        approved: true,
      });
      return { nik: params.nik, status: "approved" as const };
    },
    {
      auth: { menu: "employees", mode: "manage" },
      params: t.Object({ nik: t.String({ minLength: 1 }) }),
      response: {
        200: DecisionSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
      },
      detail: {
        summary: "Accept the photo: it becomes the employee's official photo",
      },
    }
  )

  .post(
    "/:nik/photo/submission/reject",
    async ({ params, body, principal, status }) => {
      if (principal.kind !== "user") return status(403, forbidden);
      const reason = body.reason.trim();
      if (!reason)
        return status(422, {
          code: "reason_required",
          message: "Alasan penolakan wajib diisi",
        });
      if (principal.nik === params.nik) return status(403, ownPhoto);
      const pending = await pendingOfNik(params.nik, principal);
      if (!pending) return status(404, notFound);

      const [row] = await db
        .update(sub)
        .set({
          status: "rejected",
          rejectReason: reason,
          reviewedBy: principal.id,
          reviewedAt: new Date(),
        })
        .where(and(eq(sub.id, pending.id), eq(sub.status, "pending")))
        .returning({ id: sub.id });
      if (!row) return status(404, notFound);

      await removeQuietly(pending.fileName);
      await announcePhotoDecision(pending.employeeId, pending.id, {
        approved: false,
        reason,
      });
      return { nik: params.nik, status: "rejected" as const };
    },
    {
      auth: { menu: "employees", mode: "manage" },
      params: t.Object({ nik: t.String({ minLength: 1 }) }),
      body: t.Object({
        reason: t.String({ minLength: 1, maxLength: PHOTO_REJECT_REASON_MAX }),
      }),
      response: {
        200: DecisionSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "Refuse the photo, with the reason the employee will be shown",
      },
    }
  );
