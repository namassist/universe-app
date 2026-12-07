/**
 * The ID card scan: one person, by the NIK their card carries.
 *
 * Read at a gate from a phone — scan the barcode, see who this is and what the
 * muster gave them today: department and position, the machines they may be
 * given, the unit the board seated them on, where it waits, and whether they
 * have tapped in yet.
 *
 * **Scoped like every other read of the register** (owner, 2026-09-20). A
 * `dept` role resolves its own department and nobody else, and a card it may
 * not see is the same 404 as a NIK that does not exist — which is which is not
 * a screen's business. Devices never reach here at all: a kiosk that resolved
 * any NIK would be a way to walk the register, which is exactly what the
 * display routes were shaped to prevent.
 *
 * It reads and records nothing: scanning a card is looking, not an event. The
 * card itself is assembled in `id-cards.ts`.
 */

import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { Elysia, file as elysiaFile, t } from "elysia";

import { requireAuth } from "../../plugins/auth";
import { scopeWhere } from "../auth/service";
import { db, schema } from "../../db/index";
import { acceptsGzip, stillFresh } from "../../libs/http-cache";
import { idCardsWhere } from "./cards";
import { normalizeNik } from "../external-sources/service";
import { photoMimeType, photoPath } from "../../libs/storage";
import {
  ErrorSchema,
  IdCardListSchema,
  IdCardSchema,
} from "../../libs/schemas";

const notFound = {
  code: "employee_not_found",
  message: "Kartu tidak dikenali",
};

const photoNotFound = {
  code: "photo_not_found",
  message: "Foto tidak ditemukan",
};

/** Everybody this reader may see, as a filter on `employees`. */
const inScope = (principal: Parameters<typeof scopeWhere>[0]) =>
  scopeWhere(principal, {
    dept: schema.employees.departmentId,
    self: schema.employees.nik,
  });

/**
 * The photo file of the person a scanned card names, if this reader may see
 * them. One query, scope included, so a card outside the caller's department
 * is indistinguishable from a card nobody holds.
 */
async function photoOf(
  principal: Parameters<typeof scopeWhere>[0],
  nik: string
): Promise<string | null> {
  const [person] = await db
    .select({ photoFile: schema.employees.photoFileName })
    .from(schema.employees)
    .where(and(eq(schema.employees.nik, nik), await inScope(principal)))
    .limit(1);
  return person?.photoFile ?? null;
}

export const idCardRoutes = new Elysia({
  prefix: "/id-card",
  tags: ["employees"],
})
  .use(requireAuth)

  /**
   * Every card this reader may open, for scanning without signal (mobile,
   * 2026-12-02). The pit has none for a whole shift, so the phone keeps the
   * list and reads it there.
   *
   * The scope is the per-card route's own: the list never opens anybody the
   * scan would not. Somebody off, on leave, standby or no longer working is
   * on it too, because the scan answers for them as well.
   *
   * A phone re-checks it often and it seldom changes, so it is tagged and an
   * unchanged list answers 304 with no body. The tag is a hash of the cards
   * alone: `generatedAt` moves on every request and would make every tag new.
   * It is weak because the same list leaves plain or gzipped. Every request
   * still assembles the list — the cards turn with the shift as well as with
   * the data — so a 304 saves the phone's quota, not the server's work.
   */
  .get(
    "/",
    async ({ principal, headers }) => {
      const now = new Date();
      const cards = JSON.stringify(
        await idCardsWhere(await inScope(principal), now)
      );
      const tag = createHash("sha256").update(cards).digest("hex").slice(0, 32);
      const cacheHeaders = {
        etag: `W/"${tag}"`,
        /* Personal data: no shared cache may keep it, and the phone always
           asks again with its tag. */
        "cache-control": "private, no-cache",
        vary: "accept-encoding",
      };
      if (stillFresh(headers["if-none-match"], cacheHeaders.etag))
        return new Response(null, { status: 304, headers: cacheHeaders });

      /* Assembled as text rather than returned as an object, so the cards
         hashed are the cards sent. That also puts the body past Elysia's
         response check; the route's tests hold it to the schema instead. */
      const body = `{"generatedAt":${JSON.stringify(now.toISOString())},"cards":${cards}}`;
      const json = { ...cacheHeaders, "content-type": "application/json" };
      return acceptsGzip(headers["accept-encoding"])
        ? new Response(Bun.gzipSync(body), {
            headers: { ...json, "content-encoding": "gzip" },
          })
        : new Response(body, { headers: json });
    },
    {
      auth: { menu: "scan-id", mode: "view" },
      /* No 304 here: Elysia publishes a bodiless schema as invalid
         `content`, which a generated client would choke on. The description
         names it instead, as the integration photo route does. */
      response: {
        200: IdCardListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary:
          "Every ID card this account may look up, for scanning without signal",
        description:
          'Each card is exactly what `GET /v1/id-card/{nik}` answers for that person, for everybody that route would open. Send `If-None-Match` with the last `ETag` (weak, `W/"…"`): an unchanged list answers **304 Not Modified** with no body, and the copy you hold stays current. Sent gzipped (`Content-Encoding: gzip`) when `Accept-Encoding` allows it. `Cache-Control: private, no-cache`.',
      },
    }
  )

  .get(
    "/:nik",
    async ({ params, principal, status }) => {
      /* The barcode is the card's own printing — a prefix, leading zeros —
         and the register holds the plain number. The same recipe every other
         source is matched by. */
      const nik = normalizeNik(params.nik);
      const [card] = await idCardsWhere(
        and(eq(schema.employees.nik, nik), await inScope(principal)),
        new Date()
      );
      return card ?? status(404, notFound);
    },
    {
      auth: { menu: "scan-id", mode: "view" },
      params: t.Object({ nik: t.String({ minLength: 1 }) }),
      response: {
        200: IdCardSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "The person a scanned ID card names" },
    }
  )

  /**
   * The face on the card, for the same readers and under the same scope.
   *
   * Its own route rather than `/employees/:nik/photo` because this screen is
   * granted on its own: a Manajer who may scan a card does not thereby hold
   * the employee register, and widening that route would have given it to him.
   */
  .get(
    "/:nik/photo",
    async ({ params, principal, set, status }) => {
      const photoFile = await photoOf(principal, normalizeNik(params.nik));
      if (!photoFile) return status(404, photoNotFound);

      const path = photoPath(photoFile);
      // The row can outlive the file (design D8) — a 404 the screen falls
      // back from, not a 500.
      if (!(await Bun.file(path).exists())) return status(404, photoNotFound);
      set.headers["content-type"] = photoMimeType(photoFile);
      return elysiaFile(path);
    },
    {
      auth: { menu: "scan-id", mode: "view" },
      params: t.Object({ nik: t.String({ minLength: 1 }) }),
      /* The 200 is the image itself, declared as `t.File` so the phone's
         generated client reads it as binary (the mobile spec files it under
         `image/*`). */
      response: {
        200: t.File({
          description: "The photo, as stored (JPEG, PNG or WebP)",
        }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
      },
      detail: { summary: "A scanned card's photo" },
    }
  );
