/**
 * The sideloaded app's releases (docs/prd.md, Mobile app → Client stack and
 * distribution): what a phone asks before anything else, the APK it then
 * downloads, and the Setting → Versi Android tab that uploads them.
 *
 * Sideloaded builds do not update themselves, so each one asks on opening.
 * Below the minimum it blocks with a download button; between the minimum
 * and the latest it offers the update and lets the person carry on.
 *
 * The version check and the download take no session, deliberately: an app
 * too old to talk to this API must still learn that it is too old, and fetch
 * the build that fixes it, before it tries to log in. Neither reveals more
 * than a download page would.
 *
 * A release is uploaded from the web, never configured on the server (owner,
 * 2026-12-05), and is described by its own APK: build number, version name
 * and package are read from the manifest inside it (`apk-manifest.ts`).
 */

import { and, desc, eq, isNotNull, max, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { PUSH_PLATFORMS, type PushPlatform } from "@universe/contracts";

import { ApkManifestError, readApkManifest } from "./apk-manifest";
import { requireAuth } from "../../plugins/auth";
import {
  db,
  isUniqueViolation,
  schema,
  type MobileReleaseRow,
  type Transaction,
} from "../../db/index";
import {
  apkPath,
  deleteApk,
  MAX_APK_BYTES,
  storedApkName,
  writeApk,
} from "../../libs/storage";
import { ErrorSchema } from "../../libs/schemas";

const mr = schema.mobileReleases;

/** Only Android is released from the web for now (owner, 2026-12-05). */
const RELEASE_PLATFORM = "android" satisfies PushPlatform;
const CODE_INDEX = "mobile_releases_platform_code_idx";
const APK_TYPE = "application/vnd.android.package-archive";

const releaseNotFound = {
  code: "release_not_found",
  message: "Rilis tidak ditemukan",
};

const ReleaseSchema = t.Object({
  id: t.String(),
  platform: t.UnionEnum(PUSH_PLATFORMS),
  versionCode: t.Number(),
  versionName: t.String(),
  packageName: t.String(),
  sizeBytes: t.Number(),
  sha256: t.String(),
  mandatory: t.Boolean(),
  notes: t.Nullable(t.String()),
  /** False: withdrawn, neither offered nor served. */
  active: t.Boolean(),
  /** False once the APK was deleted to free the disk; the row stays. */
  hasFile: t.Boolean(),
  createdByName: t.Nullable(t.String()),
  createdAt: t.String(),
});

const toRelease = (row: MobileReleaseRow, createdByName: string | null) => ({
  id: row.id,
  platform: row.platform,
  versionCode: row.versionCode,
  versionName: row.versionName,
  packageName: row.packageName,
  sizeBytes: row.sizeBytes,
  sha256: row.sha256,
  mandatory: row.mandatory,
  notes: row.notes,
  active: row.active,
  hasFile: row.fileName !== null,
  createdByName,
  createdAt: row.createdAt.toISOString(),
});

async function releaseById(id: string) {
  const [found] = await db
    .select({ row: mr, createdByName: schema.users.name })
    .from(mr)
    .leftJoin(schema.users, eq(schema.users.id, mr.createdBy))
    .where(eq(mr.id, id))
    .limit(1);
  return found ? toRelease(found.row, found.createdByName) : null;
}

/** Blank notes are no notes. */
const notesOf = (raw: string | undefined | null) => raw?.trim() || null;

/* ------------------------------------------------------------ version check */

/** The newest active release, and the newest active mandatory one. */
async function versionOf(platform: PushPlatform) {
  const newest = (mandatoryOnly: boolean) =>
    db
      .select()
      .from(mr)
      .where(
        and(
          eq(mr.platform, platform),
          eq(mr.active, true),
          // Never offer a link that 404s (the table's check holds this too).
          isNotNull(mr.fileName),
          mandatoryOnly ? eq(mr.mandatory, true) : undefined
        )
      )
      .orderBy(desc(mr.versionCode))
      .limit(1);
  const [[latest], [minimum]] = await Promise.all([
    newest(false),
    newest(true),
  ]);

  return {
    platform,
    minimumBuild: minimum?.versionCode ?? null,
    latestBuild: latest?.versionCode ?? null,
    minimumVersionName: minimum?.versionName ?? null,
    latestVersionName: latest?.versionName ?? null,
    // Relative, as `photoUrl` is: the phone already knows the API's origin.
    downloadUrl: latest ? `/v1/mobile/releases/${latest.id}/apk` : null,
    sha256: latest?.sha256 ?? null,
    sizeBytes: latest?.sizeBytes ?? null,
    notes: latest?.notes ?? null,
  };
}

/** A version name made safe for a download's file name. */
const fileNameOf = (versionName: string) =>
  `universe-${versionName.replace(/[^A-Za-z0-9._-]/g, "_")}.apk`;

/* ------------------------------------------------------------------- upload */

type Refusal = { code: string; message: string };

/** Why this APK cannot follow the releases already made, or null if it can. */
async function refusalFor(
  tx: Transaction,
  packageName: string,
  versionCode: number
): Promise<Refusal | null> {
  const [top] = await tx
    .select({ code: max(mr.versionCode) })
    .from(mr)
    .where(eq(mr.platform, RELEASE_PLATFORM));
  const [previous] = await tx
    .select({ packageName: mr.packageName })
    .from(mr)
    .where(eq(mr.platform, RELEASE_PLATFORM))
    .orderBy(desc(mr.versionCode))
    .limit(1);

  // A different package installs beside the app rather than over it.
  if (previous && previous.packageName !== packageName)
    return {
      code: "package_mismatch",
      message: `APK ini untuk aplikasi "${packageName}", bukan "${previous.packageName}"`,
    };
  // Equal is refused too: a phone on that build would never be offered it.
  const highest = top?.code ?? null;
  if (highest !== null && versionCode <= highest)
    return {
      code: "version_not_newer",
      message: `Build ${versionCode} tidak lebih baru dari rilis terakhir (build ${highest}). Naikkan versionCode lalu build ulang.`,
    };
  return null;
}

/**
 * Removes an APK no row will point at. A failure here is logged, not thrown:
 * the caller is already answering with the reason the upload failed, and an
 * orphaned file costs disk, not correctness.
 */
async function discardApk(fileName: string): Promise<void> {
  try {
    await deleteApk(fileName);
  } catch (error) {
    console.error(`[mobile] could not remove unused APK ${fileName}:`, error);
  }
}

/* ------------------------------------------------------------------- routes */

export const mobileRoutes = new Elysia({ prefix: "/mobile", tags: ["mobile"] })
  .use(requireAuth)

  .get("/version", ({ query }) => versionOf(query.platform), {
    query: t.Object({ platform: t.UnionEnum(PUSH_PLATFORMS) }),
    response: {
      200: t.Object({
        platform: t.UnionEnum(PUSH_PLATFORMS),
        /** Below this the app refuses to run and offers the download. */
        minimumBuild: t.Nullable(t.Number()),
        /** Below this, and at or above the minimum, it offers the update. */
        latestBuild: t.Nullable(t.Number()),
        /** The name the phone shows for `minimumBuild` ("1.0"), or null. */
        minimumVersionName: t.Nullable(t.String()),
        /** The name the phone shows for `latestBuild` ("1.1"), or null. */
        latestVersionName: t.Nullable(t.String()),
        /** The latest APK, relative to the API's origin. */
        downloadUrl: t.Nullable(t.String()),
        /** Hex SHA-256 of that APK: check it before installing. */
        sha256: t.Nullable(t.String()),
        sizeBytes: t.Nullable(t.Number()),
        /** What is new in the latest release, as the admin wrote it. */
        notes: t.Nullable(t.String()),
      }),
    },
    detail: { summary: "Whether this app build is still supported" },
  })

  /**
   * Streamed with `Bun.file`, which also answers `Range` with a 206, so a
   * download cut off on a weak signal resumes instead of starting over.
   */
  .get(
    "/releases/:id/apk",
    async ({ params, status }) => {
      const [row] = await db
        .select()
        .from(mr)
        .where(and(eq(mr.id, params.id), eq(mr.active, true)))
        .limit(1);
      if (!row?.fileName) return status(404, releaseNotFound);

      const file = Bun.file(apkPath(row.fileName));
      if (!(await file.exists())) return status(404, releaseNotFound);
      return new Response(file, {
        headers: {
          "content-type": APK_TYPE,
          "content-disposition": `attachment; filename="${fileNameOf(row.versionName)}"`,
          // Withdrawing a release must stop it being handed out, so no proxy
          // keeps a copy to serve after that.
          "cache-control": "no-cache",
        },
      });
    },
    {
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      // No 200 schema: the body is the APK.
      response: { 404: ErrorSchema },
      detail: { summary: "Download a release's APK (resumable)" },
    }
  )

  .get(
    "/releases",
    async () => {
      const rows = await db
        .select({ row: mr, createdByName: schema.users.name })
        .from(mr)
        .leftJoin(schema.users, eq(schema.users.id, mr.createdBy))
        .where(eq(mr.platform, RELEASE_PLATFORM))
        .orderBy(desc(mr.versionCode));
      return rows.map((r) => toRelease(r.row, r.createdByName));
    },
    {
      auth: { menu: "setting", mode: "view" },
      response: {
        200: t.Array(ReleaseSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "List the app's releases, newest first" },
    }
  )

  .post(
    "/releases",
    async ({ body, principal, status }) => {
      const file = body.file;
      if (file.size > MAX_APK_BYTES)
        return status(422, {
          code: "file_too_large",
          message: `Berkas melebihi ${MAX_APK_BYTES / (1024 * 1024)} MB`,
        });

      const bytes = new Uint8Array(await file.arrayBuffer());
      let manifest;
      try {
        manifest = readApkManifest(bytes);
      } catch (error) {
        if (error instanceof ApkManifestError)
          return status(422, { code: "invalid_apk", message: error.message });
        throw error;
      }

      // Written before the row, so a row never names a file that is not
      // there; removed again whenever the row is not written.
      const fileName = storedApkName();
      const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
      let outcome: { refusal: Refusal } | { id: string };
      try {
        await writeApk(fileName, bytes);
        outcome = await db.transaction(async (tx) => {
          // One upload at a time: the checks below read what the insert must
          // follow, and two uploads checked side by side could both pass.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('mobile_releases'))`
          );
          const refusal = await refusalFor(
            tx,
            manifest.packageName,
            manifest.versionCode
          );
          if (refusal) return { refusal };
          const [row] = await tx
            .insert(mr)
            .values({
              platform: RELEASE_PLATFORM,
              versionCode: manifest.versionCode,
              versionName: manifest.versionName,
              packageName: manifest.packageName,
              fileName,
              sizeBytes: bytes.length,
              sha256,
              mandatory: body.mandatory ?? false,
              notes: notesOf(body.notes),
              createdBy: principal.id,
            })
            .returning({ id: mr.id });
          return { id: row!.id };
        });
      } catch (error) {
        await discardApk(fileName);
        if (isUniqueViolation(error, CODE_INDEX))
          return status(422, {
            code: "version_not_newer",
            message: `Build ${manifest.versionCode} sudah pernah dirilis`,
          });
        throw error;
      }
      if ("refusal" in outcome) {
        await discardApk(fileName);
        return status(422, outcome.refusal);
      }
      return status(201, (await releaseById(outcome.id))!);
    },
    {
      auth: { menu: "setting", mode: "manage" },
      body: t.Object({
        file: t.File(),
        // Multipart fields arrive as text: "true" / "false".
        mandatory: t.Optional(t.BooleanString()),
        notes: t.Optional(t.String({ maxLength: 2000 })),
      }),
      response: {
        201: ReleaseSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Upload an APK as a new release" },
    }
  )

  .patch(
    "/releases/:id",
    async ({ params, body, status }) => {
      const [current] = await db
        .select({ id: mr.id })
        .from(mr)
        .where(and(eq(mr.id, params.id), eq(mr.platform, RELEASE_PLATFORM)))
        .limit(1);
      if (!current) return status(404, releaseNotFound);

      const changes = {
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.mandatory !== undefined ? { mandatory: body.mandatory } : {}),
        ...(body.notes !== undefined ? { notes: notesOf(body.notes) } : {}),
      };
      if (Object.keys(changes).length) {
        // Restoring needs the file, checked in the same statement that
        // restores, so a delete racing it cannot slip in between.
        const [updated] = await db
          .update(mr)
          .set(changes)
          .where(
            and(
              eq(mr.id, params.id),
              body.active === true ? isNotNull(mr.fileName) : undefined
            )
          )
          .returning({ id: mr.id });
        if (!updated)
          return status(409, {
            code: "apk_missing",
            message: "Berkas APK rilis ini sudah dihapus; unggah build baru",
          });
      }
      return (await releaseById(params.id))!;
    },
    {
      auth: { menu: "setting", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      body: t.Object({
        /** False withdraws the release; true puts it back. */
        active: t.Optional(t.Boolean()),
        mandatory: t.Optional(t.Boolean()),
        notes: t.Optional(t.Nullable(t.String({ maxLength: 2000 }))),
      }),
      response: {
        200: ReleaseSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
      },
      detail: { summary: "Withdraw, restore, or edit a release" },
    }
  )

  /**
   * Frees the disk a withdrawn release holds. The row stays: its build number
   * may already be on phones, and a later upload must not reuse it.
   */
  .delete(
    "/releases/:id/apk",
    async ({ params, status }) => {
      const [row] = await db
        .select({ active: mr.active, fileName: mr.fileName })
        .from(mr)
        .where(and(eq(mr.id, params.id), eq(mr.platform, RELEASE_PLATFORM)))
        .limit(1);
      if (!row) return status(404, releaseNotFound);
      if (row.active)
        return status(409, {
          code: "release_active",
          message: "Tarik rilis ini dulu sebelum menghapus berkasnya",
        });

      if (row.fileName) {
        // The row first: a file left behind is waste, a row pointing at no
        // file would be a release that cannot be served. Still withdrawn and
        // still this file, or a restore raced it and nothing is cleared.
        const [cleared] = await db
          .update(mr)
          .set({ fileName: null })
          .where(
            and(
              eq(mr.id, params.id),
              eq(mr.active, false),
              eq(mr.fileName, row.fileName)
            )
          )
          .returning({ id: mr.id });
        if (!cleared)
          return status(409, {
            code: "release_active",
            message: "Rilis ini baru saja diaktifkan lagi; tarik dulu",
          });
        await deleteApk(row.fileName);
      }
      return (await releaseById(params.id))!;
    },
    {
      auth: { menu: "setting", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      response: {
        200: ReleaseSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
      },
      detail: { summary: "Delete a withdrawn release's APK" },
    }
  );
