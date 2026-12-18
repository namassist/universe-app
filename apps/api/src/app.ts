import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { API_VERSION } from "@universe/contracts";
import { logger } from "@logger";

import { env, isProd } from "./env";
import { pingDb } from "./db/index";
import { pingRedis } from "./libs/redis";
import { opsMetrics } from "./modules/operations-center/service";
import {
  pingApkStorage,
  pingImportStorage,
  pingPhotoStorage,
  pingSoundStorage,
} from "./libs/storage";
import { authRoutes } from "./modules/auth/index";
import { dashboardRoutes } from "./modules/report/dashboard";
import { devicesRoutes, displayRoutes } from "./modules/muster/devices";
import { runTextsRoutes, soundsRoutes } from "./modules/muster/display-content";
import { employeesRoutes } from "./modules/roster/employees";
import { photoSubmissionRoutes } from "./modules/notice/photo-submissions";
import { fingerprintMachineRoutes } from "./modules/fingerprint/index";
import { printerRoutes } from "./modules/ticket/printers";
import { reportRoutes } from "./modules/report/index";
import { leaderboardRoutes } from "./modules/points/index";
import { fleetActualRoutes } from "./modules/allocation/actual";
import { fleetAllocationRoutes } from "./modules/allocation/index";
import { planGenerateRoutes } from "./modules/allocation/generate";
import { allocationPriorityRoutes } from "./modules/allocation/priority";
import { notificationRoutes } from "./modules/notice/index";
import { opsRoutes } from "./modules/operations-center/index";
import { integrationClientRoutes } from "./modules/integration/clients";
import { integrationRoutes } from "./modules/integration/index";
import { monitoringTapRoutes } from "./modules/fingerprint/monitoring-tap";
import { ticketRoutes } from "./modules/ticket/index";
import { fleetsRoutes } from "./modules/fleet/index";
import {
  attendanceSyncRoutes,
  fitToWorkSyncRoutes,
} from "./modules/readiness/ingest-sync";
import {
  attendanceDisplayRoutes,
  fitWorkDisplayRoutes,
} from "./modules/readiness/display";
import { attendanceScanRoutes } from "./modules/readiness/scans";
import { idCardRoutes } from "./modules/ticket/id-card";
import { meRoutes } from "./modules/auth/me";
import { mobileRoutes } from "./modules/mobile/index";
import { masterRoutes } from "./modules/master/index";
import { rolesRoutes } from "./modules/auth/roles";
import { rosterRoutes } from "./modules/roster/index";
import { rosterCorrectionRoutes } from "./modules/roster/corrections";
import { timelineRoutes } from "./modules/muster/index";
import { unitStatusRoutes } from "./modules/fleet/unit-status";
import { busSchedulesRoutes, unitsRoutes } from "./modules/fleet/units";
import { usersRoutes } from "./modules/auth/users";
import { validationIssues } from "./libs/validation-issues";

/**
 * Everything mounts under /v1 from day one.
 *
 * Web deploys in lockstep with this API, but a shipped mobile build does not —
 * users can sit on an old version for weeks. Adding the prefix later means
 * touching every route and every client.
 */
const api = new Elysia({ prefix: `/${API_VERSION}` })
  .use(authRoutes)
  .use(dashboardRoutes)
  .use(rolesRoutes)
  .use(usersRoutes)
  .use(devicesRoutes)
  .use(displayRoutes)
  .use(masterRoutes)
  .use(employeesRoutes)
  .use(photoSubmissionRoutes)
  .use(rosterRoutes)
  .use(rosterCorrectionRoutes)
  .use(unitsRoutes)
  .use(busSchedulesRoutes)
  .use(fleetsRoutes)
  .use(allocationPriorityRoutes)
  .use(notificationRoutes)
  .use(monitoringTapRoutes)
  .use(ticketRoutes)
  .use(unitStatusRoutes)
  .use(fleetAllocationRoutes)
  .use(planGenerateRoutes)
  .use(fleetActualRoutes)
  .use(fitToWorkSyncRoutes)
  .use(attendanceSyncRoutes)
  .use(fitWorkDisplayRoutes)
  .use(attendanceDisplayRoutes)
  .use(attendanceScanRoutes)
  .use(idCardRoutes)
  .use(meRoutes)
  .use(mobileRoutes)
  .use(runTextsRoutes)
  .use(soundsRoutes)
  .use(timelineRoutes)
  .use(fingerprintMachineRoutes)
  .use(printerRoutes)
  .use(reportRoutes)
  .use(leaderboardRoutes)
  .use(opsRoutes)
  .use(integrationClientRoutes)
  .use(integrationRoutes);

export const app = new Elysia()
  /* First, so its clock starts before CORS, auth and validation run — their
     time and their rejections are part of what the Operations Center shows. */
  .use(opsMetrics())
  .use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
      // The export's file name (it says its dates) is read by the browser.
      exposeHeaders: ["content-disposition"],
    })
  )
  .use(
    openapi({
      documentation: {
        info: { title: "Universe API", version: "1.0.0" },
        tags: [
          { name: "auth", description: "Sessions and credentials" },
          { name: "roles", description: "Roles and permissions" },
          { name: "users", description: "Account management" },
          { name: "devices", description: "Display device registry" },
          { name: "display", description: "Kiosk data and heartbeat" },
          { name: "master", description: "Master lookup catalogues" },
          { name: "employees", description: "Employee register and photos" },
          {
            name: "roster",
            description: "Monthly roster documents mirrored from unggul_att",
          },
          { name: "units", description: "Unit registry" },
          { name: "bus", description: "Bus departure schedules" },
          { name: "sounds", description: "Sound clips and their audio" },
          { name: "timeline", description: "Morning allocation schedule" },
          {
            name: "fit-to-work",
            description: "FTW verdict snapshots from savera",
          },
          {
            name: "attendance",
            description: "Fingerprint tap snapshots from Nakula",
          },
          {
            name: "fingerprint",
            description: "Fingerprint machine registry for the monitoring TV",
          },
          {
            name: "ops",
            description: "Operations Center (its own password, outside roles)",
          },
          {
            name: "integrations",
            description:
              "Reads for other services on the site network (per-service token)",
          },
        ],
        components: {
          securitySchemes: {
            integrationToken: {
              type: "http",
              scheme: "bearer",
              description: "A `uvk_…` token issued under Integrasi API",
            },
          },
        },
      },
    })
  )
  .onError((context) => {
    const { code, error, status } = context;
    // Never leak internals to clients; log them instead.
    if (code === "VALIDATION") {
      // error.message is a giant TypeBox dump — unusable by a client. Flatten
      // it to per-field issues so web/mobile can highlight the right input.
      const issues = validationIssues(error);
      return status(422, {
        code: "validation_failed",
        message: "Request failed validation",
        issues,
      });
    }
    if (code === "NOT_FOUND")
      return status(404, { code: "not_found", message: "Route not found" });

    // The pathname only: a query string can carry a token. `principal` is there
    // when the auth macro ran before the handler failed, and absent otherwise.
    const principal = (context as { principal?: { kind: string; id: string } })
      .principal;
    logger.error(
      {
        method: context.request.method,
        path: new URL(context.request.url).pathname,
        status: 500,
        code: "internal_error",
        ...(principal?.kind === "user" && { userId: principal.id }),
        err: error,
      },
      "unhandled error"
    );
    return status(500, {
      code: "internal_error",
      message: isProd ? "Something went wrong" : String(error),
    });
  })
  .get("/health", async ({ status }) => {
    const [
      database,
      cache,
      soundStorage,
      photoStorage,
      importStorage,
      apkStorage,
    ] = await Promise.all([
      pingDb(),
      pingRedis(),
      pingSoundStorage(),
      pingPhotoStorage(),
      pingImportStorage(),
      pingApkStorage(),
    ]);
    const body = {
      ok:
        database &&
        cache &&
        soundStorage &&
        photoStorage &&
        importStorage &&
        apkStorage,
      version: API_VERSION,
      database,
      cache,
      // A misconfigured SOUND_DIR is an unmounted volume, and the symptom
      // otherwise is the *first upload* failing — long after the deploy that
      // caused it. Reporting it here makes it a startup-time fact.
      soundStorage,
      // Same reasoning, one step worse: a lost PHOTO_DIR leaves every
      // `photo_file_name` in the database pointing at nothing.
      photoStorage,
      // The mildest of the three — nothing in the database points at it — but
      // an unwritable IMPORT_DIR turns every roster preview past its first page
      // into a 404 that reads like a bug in the importer (design D8).
      importStorage,
      // A lost APK_DIR leaves the offered update undownloadable.
      apkStorage,
    };
    // 503 so a load balancer or container healthcheck actually reacts.
    return body.ok ? body : status(503, body);
  })
  .use(api);

/** Consumed by web/mobile through Eden Treaty. Type-only — erased at build. */
export type App = typeof app;
