/**
 * The allocation schedule as configuration — both shifts of it.
 *
 * These rows are what `scheduler.ts` reads each minute. Editing a stage's time
 * changes when it next fires with no deploy, which is the point — the schedule
 * is an operational decision, not a constant.
 *
 * `shift` is what lets two rows carry the same action twelve hours apart: the
 * day's finger-in deadline and the night's are the same kind of thing at
 * different times, and a reader asking for one must not have to compare clocks
 * to work out which is which.
 */

import { and, asc, eq } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  DEFAULT_SOUND_OFFSET,
  SOUND_OFFSET_MAX,
  SOUND_OFFSET_MIN,
  TIMELINE_ACTION_LABELS,
  type ShiftKind,
  type TimelineAction,
} from "@universe/contracts";

import { requireAuth } from "../plugins/auth";
import { db, schema, type TimelineStageRow } from "../db/index";
import { currentShift } from "../current-shift";
import { readMusterStages } from "../modules/operations-center/service";
import { rearmShift } from "../scheduler";
import { shiftGates } from "../stage-time";
import { editRefused, type RunningMuster } from "../modules/roster/service";
import {
  ErrorSchema,
  MusterStageSchema,
  OptionalShiftKindSchema,
  ShiftKindSchema,
  OptionalTimelineActionSchema,
  TimelineActionSchema,
  TimelineStageSchema,
} from "../libs/schemas";

/** Postgres `time` reads back "HH:MM:SS"; the schedule is to the minute. */
const toStage = (row: TimelineStageRow) => ({
  id: row.id,
  name: row.name,
  at: row.at.slice(0, 5),
  action: row.action,
  shift: row.shift,
  active: row.active,
  soundId: row.soundId,
  soundOffsetMinutes: row.soundOffsetMinutes,
  createdAt: row.createdAt.toISOString(),
});

const notFound = {
  code: "stage_not_found",
  message: "Tahapan tidak ditemukan",
};

/**
 * Whether a sound the caller named exists.
 *
 * Checked here rather than left to the foreign key: a stage naming a sound
 * nobody uploaded is a mistake in a form, and "tahapan gagal disimpan" from a
 * constraint says nothing about which field caused it.
 */
async function soundMissing(soundId: string | null | undefined) {
  if (!soundId) return false;
  const [row] = await db
    .select({ id: schema.sounds.id })
    .from(schema.sounds)
    .where(eq(schema.sounds.id, soundId))
    .limit(1);
  return !row;
}

/**
 * The muster running now, for the edit guard — null between them.
 *
 * Read from the same `shift-start` gates the walls turn over on, so "the
 * muster is on" means here exactly what it means on the yard's screens.
 */
async function runningMuster(now: Date): Promise<RunningMuster | null> {
  const gates = await shiftGates();
  const current = currentShift(now, gates);
  if (!current) return null;
  const startsAt = gates[current.shift];
  return startsAt
    ? { shift: current.shift, startsAt: startsAt.slice(0, 5) }
    : null;
}

/** Whether the running muster has already reached this stage. */
async function passed(stage: {
  at: string;
  shift: ShiftKind | null;
}): Promise<boolean> {
  const now = new Date();
  return editRefused({
    stageAt: stage.at.slice(0, 5),
    stageShift: stage.shift,
    running: await runningMuster(now),
    now,
  });
}

const editClosed = {
  code: "stage_passed",
  message:
    "Tahap ini sudah lewat di muster yang sedang berjalan — jadwal hanya boleh diubah sebelum jamnya",
};

const soundNotFound = {
  code: "validation_failed",
  message: "Suara yang dipilih tidak ada di master Suara",
};

const AT_PATTERN = "^([01][0-9]|2[0-3]):[0-5][0-9]$";

/** Whole minutes, five before to five after (owner, 2026-10-10). */
const SoundOffsetSchema = t.Integer({
  minimum: SOUND_OFFSET_MIN,
  maximum: SOUND_OFFSET_MAX,
});

/**
 * The order the muster's gates have to keep, and why each pair matters.
 *
 * Not the whole schedule — only the two relationships where getting it wrong
 * damages a morning rather than merely looking odd.
 *
 * `spare-validate` **after** `finger-in`: a board built before the tap
 * deadline judges people who were still entitled to arrive, and because a
 * stage is claimed once it fires, that wrong board is the one the yard uses
 * until the bus leaves. There is no second attempt.
 *
 * A pull **at or before** the deadline it runs until: a window is the span
 * between the two, so opening a pull after its own deadline is a window of
 * nothing — which is how the readings tables stood still all morning before
 * they ran until their deadlines at all.
 */
const ORDER: {
  action: TimelineAction;
  against: TimelineAction;
  /** `after`: strictly later. `notAfter`: at or before. */
  rule: "after" | "notAfter";
  why: string;
}[] = [
  {
    action: "spare-validate",
    against: "finger-in",
    rule: "after",
    why: "papan tidak boleh dibangun sebelum batas tap lewat",
  },
  {
    action: "finger-ingest",
    against: "finger-in",
    rule: "notAfter",
    why: "penarikan berjalan sampai batasnya, jadi tidak boleh dibuka setelahnya",
  },
  {
    action: "ftw-ingest",
    against: "ftw-deadline",
    rule: "notAfter",
    why: "penarikan berjalan sampai batasnya, jadi tidak boleh dibuka setelahnya",
  },
];

/**
 * Whether a stage would sit out of order, as the message to refuse it with.
 *
 * `null` when it is fine, when it governs no shift — the `other` markers sit
 * outside the muster's order entirely — or when its partner is not configured,
 * which the engine already refuses at dispatch with a message naming the
 * missing stage.
 *
 * Compared against the **latest** partner for `after` and the **earliest** for
 * `notAfter`: a schedule carrying two rows for one gate is already ambiguous —
 * `stageTimeOf` takes whichever the database hands back first — so the
 * conservative end is the honest one to hold a new stage to.
 */
async function outOfOrder(stage: {
  at: string;
  action: TimelineAction;
  shift: ShiftKind | null;
  active: boolean;
}): Promise<string | null> {
  if (!stage.shift || !stage.active) return null;
  const rule = ORDER.find((r) => r.action === stage.action);
  if (!rule) return null;

  const rows = await db
    .select({ at: schema.timelineStages.at })
    .from(schema.timelineStages)
    .where(
      and(
        eq(schema.timelineStages.action, rule.against),
        eq(schema.timelineStages.shift, stage.shift),
        eq(schema.timelineStages.active, true)
      )
    );
  if (!rows.length) return null;

  const times = rows.map((r) => r.at.slice(0, 5)).sort();
  const partner = rule.rule === "after" ? times[times.length - 1]! : times[0]!;
  const ok = rule.rule === "after" ? stage.at > partner : stage.at <= partner;
  if (ok) return null;

  const label = TIMELINE_ACTION_LABELS[stage.action];
  const other = TIMELINE_ACTION_LABELS[rule.against];
  return rule.rule === "after"
    ? `"${label}" harus setelah "${other}" (${partner}), bukan ${stage.at} — ${rule.why}`
    : `"${label}" harus sebelum atau sama dengan "${other}" (${partner}), bukan ${stage.at} — ${rule.why}`;
}

export const timelineRoutes = new Elysia({
  prefix: "/timeline",
  tags: ["timeline"],
})
  .use(requireAuth)

  .get(
    "/",
    async () => {
      const rows = await db
        .select()
        .from(schema.timelineStages)
        .orderBy(asc(schema.timelineStages.at));
      return rows.map(toStage);
    },
    {
      auth: { menu: "timeline", mode: "view" },
      response: {
        200: t.Array(TimelineStageSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "List the allocation schedule" },
    }
  )

  /**
   * The running muster, read only: each stage, whether it ran and how, and
   * the scheduler's heartbeat (docs/prd.md, Mobile app → Superadmin). The
   * Operations Center's own reading, for a person who holds `timeline` but
   * not the ops password; nothing beyond the muster leaves here.
   */
  .get(
    "/runs",
    async () => {
      const { runningShift, schedulerLastTick, stages } =
        await readMusterStages();
      return { runningShift, schedulerLastTick, stages };
    },
    {
      auth: { menu: "timeline", mode: "view" },
      response: {
        200: t.Object({
          runningShift: t.Nullable(
            t.Object({ date: t.String(), shift: ShiftKindSchema })
          ),
          schedulerLastTick: t.Nullable(t.String()),
          stages: t.Array(MusterStageSchema),
        }),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "The running muster's stages and the scheduler's heartbeat",
      },
    }
  )

  .post(
    "/",
    async ({ body, status }) => {
      const name = body.name.trim();
      if (!name)
        return status(422, {
          code: "validation_failed",
          message: "Nama tahap tidak boleh kosong",
        });

      const disorder = await outOfOrder({
        at: body.at,
        action: body.action,
        shift: body.shift ?? null,
        active: body.active ?? true,
      });
      if (disorder)
        return status(422, { code: "stage_out_of_order", message: disorder });
      if (await soundMissing(body.soundId)) return status(422, soundNotFound);

      const [row] = await db
        .insert(schema.timelineStages)
        .values({
          name,
          at: `${body.at}:00`,
          action: body.action,
          shift: body.shift ?? null,
          active: body.active ?? true,
          soundId: body.soundId ?? null,
          soundOffsetMinutes: body.soundOffsetMinutes ?? DEFAULT_SOUND_OFFSET,
        })
        .returning();
      return status(201, toStage(row!));
    },
    {
      auth: { menu: "timeline", mode: "manage" },
      // `action` is required rather than optional: an optional enum injects its
      // first value when absent, which would silently make an unspecified stage
      // an FTW deadline. An unknown value is refused by the schema with 422.
      body: t.Object({
        name: t.String({ minLength: 1 }),
        at: t.String({ pattern: AT_PATTERN }),
        action: TimelineActionSchema,
        // Optional *and* nullable, unlike `action`: a stage governing neither
        // shift is a real thing (the `other` markers), so absent means null
        // rather than a value the caller never chose. It must be the
        // spelled-out union — `t.UnionEnum` injects its first value when the
        // field is absent, which made an unspecified stage a day stage.
        shift: OptionalShiftKindSchema,
        active: t.Optional(t.Boolean()),
        /** Optional and nullable: most stages are silent. */
        soundId: t.Optional(t.Nullable(t.String({ format: "uuid" }))),
        /** Minutes from the stage: negative before, positive after. */
        soundOffsetMinutes: t.Optional(SoundOffsetSchema),
      }),
      response: {
        201: TimelineStageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Add a stage to the allocation schedule" },
    }
  )

  .patch(
    "/:id",
    async ({ params, body, status }) => {
      /* Read first, because a patch is partial: the rule is about the stage
         the edit would leave behind, not about the fields it mentions. */
      const [before] = await db
        .select()
        .from(schema.timelineStages)
        .where(eq(schema.timelineStages.id, params.id))
        .limit(1);
      if (!before) return status(404, notFound);

      /* Only a change to when it fires or what it governs: renaming a stage
         the muster has passed, giving it a sound or moving when that sound
         plays, is harmless — none of it judges anybody — and
         refusing it would be a rule about the wrong thing. Turning a passed
         `finger-in` into `other`, or moving it to the other shift, is as
         final for the muster as deleting it. A real change, not a field
         present: the Timeline menu sends the whole row back on every save,
         so an unchanged value is not one. */
      const retimes =
        (body.at !== undefined && body.at !== before.at.slice(0, 5)) ||
        (body.active !== undefined && body.active !== before.active) ||
        (body.action !== undefined && body.action !== before.action) ||
        (body.shift !== undefined && body.shift !== before.shift);
      if (retimes && (await passed(before))) return status(422, editClosed);

      const disorder = await outOfOrder({
        at: body.at ?? before.at.slice(0, 5),
        action: body.action ?? before.action,
        shift: body.shift !== undefined ? body.shift : before.shift,
        active: body.active ?? before.active,
      });
      if (disorder)
        return status(422, { code: "stage_out_of_order", message: disorder });
      if (await soundMissing(body.soundId)) return status(422, soundNotFound);

      const [row] = await db
        .update(schema.timelineStages)
        .set({
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.at !== undefined ? { at: `${body.at}:00` } : {}),
          ...(body.action !== undefined ? { action: body.action } : {}),
          ...(body.shift !== undefined ? { shift: body.shift } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
          ...(body.soundId !== undefined ? { soundId: body.soundId } : {}),
          ...(body.soundOffsetMinutes !== undefined
            ? { soundOffsetMinutes: body.soundOffsetMinutes }
            : {}),
        })
        .where(eq(schema.timelineStages.id, params.id))
        .returning();
      if (!row) return status(404, notFound);
      return toStage(row);
    },
    {
      auth: { menu: "timeline", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        name: t.Optional(t.String({ minLength: 1 })),
        at: t.Optional(t.String({ pattern: AT_PATTERN })),
        action: OptionalTimelineActionSchema,
        shift: OptionalShiftKindSchema,
        active: t.Optional(t.Boolean()),
        soundId: t.Optional(t.Nullable(t.String({ format: "uuid" }))),
        /** Minutes from the stage: negative before, positive after. */
        soundOffsetMinutes: t.Optional(SoundOffsetSchema),
      }),
      response: {
        200: TimelineStageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Edit a stage" },
    }
  )

  .delete(
    "/:id",
    async ({ params, status }) => {
      /* The same rule as an edit: deleting a gate the running muster has
         passed — today's `finger-in` at 05:40, say — takes the board and
         every slip for the shift with it. */
      const [before] = await db
        .select()
        .from(schema.timelineStages)
        .where(eq(schema.timelineStages.id, params.id))
        .limit(1);
      if (!before) return status(404, notFound);
      if (await passed(before)) return status(422, editClosed);

      const [row] = await db
        .delete(schema.timelineStages)
        .where(eq(schema.timelineStages.id, params.id))
        .returning({ id: schema.timelineStages.id });
      if (!row) return status(404, notFound);
      return { ok: true };
    },
    {
      auth: { menu: "timeline", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Remove a stage" },
    }
  )

  .post(
    "/reset/:shift",
    async ({ params }) => {
      /* Re-arms the muster's two long-running windows against the timeline as
         it now reads — nothing more. The stage hooks are deliberately not
         re-run: `spare-validate` would rebuild the allocation board,
         discarding hand placements and reseating units already printed on
         slips (owner, 2026-09-15). */
      const armed = await rearmShift(params.shift);
      return { shift: params.shift, ...armed };
    },
    {
      auth: { menu: "timeline", mode: "manage" },
      params: t.Object({ shift: ShiftKindSchema }),
      response: {
        200: t.Object({
          shift: ShiftKindSchema,
          /** When taps will now be collected until; null when nothing runs. */
          collectUntil: t.Nullable(t.String()),
          /** When the booths will now be held open until. */
          listenUntil: t.Nullable(t.String()),
        }),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "Re-arm a shift's collection and listening windows",
      },
    }
  );
