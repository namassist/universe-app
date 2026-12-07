import { Elysia } from "elysia";
import { cors } from "@elysiajs/cors";
import { openapi } from "@elysiajs/openapi";
import { API_VERSION } from "@universe/contracts";

import { env, isProd } from "./env";
import { pingDb } from "./db";
import { pingRedis } from "./redis";
import { startProber } from "./prober";
import { startScheduler } from "./scheduler";
import { opsMetrics } from "./ops/metrics";
import {
  pingApkStorage,
  pingImportStorage,
  pingPhotoStorage,
  pingSoundStorage,
} from "./storage";
import { authRoutes } from "./routes/auth";
import { dashboardRoutes } from "./routes/dashboard";
import { devicesRoutes, displayRoutes } from "./routes/devices";
import { runTextsRoutes, soundsRoutes } from "./routes/display-content";
import { employeesRoutes } from "./routes/employees";
import { photoSubmissionRoutes } from "./routes/photo-submissions";
import { fingerprintMachineRoutes } from "./routes/fingerprint-machines";
import { printerRoutes } from "./routes/printers";
import { reportRoutes } from "./routes/reports";
import { leaderboardRoutes } from "./routes/leaderboard";
import { fleetActualRoutes } from "./routes/fleet-actual";
import { fleetAllocationRoutes } from "./routes/fleet-allocation";
import { planGenerateRoutes } from "./routes/fleet-allocation-generate";
import { allocationPriorityRoutes } from "./routes/allocation-priority";
import { notificationRoutes } from "./routes/notifications";
import { opsRoutes } from "./routes/ops";
import { integrationClientRoutes } from "./routes/integration-clients";
import { integrationRoutes } from "./routes/integrations";
import { monitoringTapRoutes } from "./routes/monitoring-tap";
import { ticketRoutes } from "./routes/tickets";
import { fleetsRoutes } from "./routes/fleets";
import {
  attendanceSyncRoutes,
  fitToWorkSyncRoutes,
} from "./routes/ingest-sync";
import {
  attendanceDisplayRoutes,
  fitWorkDisplayRoutes,
} from "./routes/readiness-display";
import { attendanceScanRoutes } from "./routes/attendance-scans";
import { idCardRoutes } from "./routes/id-card";
import { meRoutes } from "./routes/me";
import { mobileRoutes } from "./routes/mobile";
import { masterRoutes } from "./routes/master";
import { rolesRoutes } from "./routes/roles";
import { rosterRoutes } from "./routes/roster";
import { rosterCorrectionRoutes } from "./routes/roster-corrections";
import { timelineRoutes } from "./routes/timeline";
import { unitStatusRoutes } from "./routes/unit-status";
import { busSchedulesRoutes, unitsRoutes } from "./routes/units";
import { usersRoutes } from "./routes/users";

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
  .onError(({ code, error, status }) => {
    // Never leak internals to clients; log them instead.
    if (code === "VALIDATION") {
      // error.message is a giant TypeBox dump — unusable by a client. Flatten
      // it to per-field issues so web/mobile can highlight the right input.
      const issues = error.all.flatMap((issue) =>
        "path" in issue
          ? [
              {
                field: issue.path.replace(/^\//, ""),
                message: issue.summary ?? issue.message,
              },
            ]
          : []
      );
      return status(422, {
        code: "validation_failed",
        message: "Request failed validation",
        issues,
      });
    }
    if (code === "NOT_FOUND")
      return status(404, { code: "not_found", message: "Route not found" });

    console.error("[api] unhandled", error);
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
  .use(api)
  .listen(env.PORT);

// Runs in-process rather than as its own service: it is a minute timer and a
// Redis key, and the lock is what makes several API processes safe (design D9),
// so a separate deployable would add an operational unit for no guarantee.
startScheduler();

// Likewise in-process, and behind the same kind of Redis lease: the prober is
// an interval and fifty-eight short-lived sockets, not a service.
startProber();

console.log(`[api] listening on http://localhost:${env.PORT}`);
console.log(`[api] openapi docs at http://localhost:${env.PORT}/openapi`);

/** Consumed by web/mobile through Eden Treaty. Type-only — erased at build. */
export type App = typeof app;
