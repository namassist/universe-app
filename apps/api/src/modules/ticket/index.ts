/**
 * Muster tickets — the slip a person walks away with.
 *
 * Its own screen rather than a tab under the tap monitor, because it answers
 * its own question. The tap monitor is read while asking about a *tap*: did he
 * tap at all, and where. This is read while asking about a *slip*: did it come
 * out of the printer, and if not, whose hand is empty.
 *
 * Read-only except for one act — printing a stored ticket again. The ticket
 * itself is never edited: it was rendered from what was true at the tap, and a
 * reprint sends those same bytes to the printer a second time.
 */

import { eq } from "drizzle-orm";
import { Elysia, t } from "elysia";

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE,
  parseFilters,
  parseSort,
  TICKET_FILTER_SPEC,
  TICKET_MAX_RANGE_DAYS,
  TICKET_SORT_SPEC,
  type TicketFilterField,
} from "@universe/contracts";

import { requireAuth } from "../../plugins/auth";
import { db, schema } from "../../db/index";
import { ErrorSchema, TicketListSchema } from "../../libs/schemas";
import { nikInScope } from "../auth/service";
import { isRangeInvalid, resolveFtwRange } from "../readiness/service";
import { reprintTicket } from "./issue";
import { ticketPage } from "./list";
import { env } from "../../env";

const invalidRange = {
  code: "invalid_range",
  message: `Rentang tanggal terbalik atau lebih dari ${TICKET_MAX_RANGE_DAYS} hari`,
};

export const ticketRoutes = new Elysia({
  prefix: "/tickets",
  tags: ["tickets"],
})
  .use(requireAuth)

  /**
   * One page of the ticket list (ADR-0012, ADR-0013). Tanggal is relative in
   * the URL and resolved here against the site's clock; a reversed or over-long
   * range is refused rather than read as today. The caller's scope is a where
   * clause on the slip's NIK, so a department-scoped account is limited on the
   * page, the total and the counts alike.
   */
  .get(
    "/",
    async ({ query, principal, status }) => {
      if (isRangeInvalid(query.date)) return status(422, invalidRange);
      const filters = parseFilters(
        TICKET_FILTER_SPEC,
        (name) => query[name as TicketFilterField]
      );
      const page = Math.min(query.page ?? 1, MAX_PAGE);
      const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
      const result = await ticketPage(
        {
          range: resolveFtwRange(filters.date, new Date()),
          q: query.q,
          filters,
          sort: parseSort(TICKET_SORT_SPEC, query.sort),
        },
        await nikInScope(principal, schema.tickets.nik),
        { page, pageSize }
      );
      return {
        rows: result.rows,
        total: result.total,
        page,
        pageSize,
        printed: result.printed,
        failed: result.failed,
        dry: result.dry,
        printing: env.TICKET_PRINTING,
      };
    },
    {
      auth: { menu: "tiket", mode: "view" },
      /* Every filter is a string in the grammar's `operator.value` form; the
         parser drops what is malformed, so a bad value never reaches SQL and
         never becomes a default the caller did not ask for. */
      query: t.Object({
        /** NIK or name, matched loosely: it is typed at a counter. */
        q: t.Optional(t.String()),
        date: t.Optional(t.String()),
        department: t.Optional(t.String()),
        role: t.Optional(t.String()),
        shift: t.Optional(t.String()),
        status: t.Optional(t.String()),
        printer: t.Optional(t.String()),
        sort: t.Optional(t.String()),
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: TicketListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "A page of issued tickets",
        description:
          "Paged (ADR-0012): no unbounded mode. `date` is Tanggal (`today`, `yesterday`, `last.7`, `last.30`, `on.<day>` or `between.<from>,<to>`, at most 62 days; default `today`), resolved against the site's clock. `department` and `printer` (ids), `role` (`standing`, `spare`; also `empty` and `notempty`), `shift` (`day`, `night`) and `status` (`printed`, `failed`, `dry`) are `in.<values>` or `notin.<values>`. Fields combine with AND; a malformed value is ignored. `q` matches name and NIK. `sort` is `at.asc` or `at.desc`; absent is the default order (day newest first, then failed, dry, printed, then the newest tap, then id). `printed`, `failed` and `dry` count the whole filtered set. The caller's scope narrows the page, the total and the counts, and fails closed.",
      },
    }
  )

  /**
   * The printers a reprint may be sent to: every active one, with the machine
   * it stands beside. Served here rather than from the printer registry so a
   * Tiket user needs no grant on that menu to pick one (owner, 2026-10-10).
   */
  .get(
    "/printers",
    async () =>
      db
        .select({
          id: schema.printers.id,
          name: schema.printers.name,
          ip: schema.printers.ip,
          machine: schema.fingerprintMachines.name,
        })
        .from(schema.printers)
        .leftJoin(
          schema.fingerprintMachines,
          eq(schema.fingerprintMachines.printerId, schema.printers.id)
        )
        .where(eq(schema.printers.active, true))
        .orderBy(schema.printers.name),
    {
      auth: { menu: "tiket", mode: "view" },
      response: {
        200: t.Array(
          t.Object({
            id: t.String(),
            name: t.String(),
            ip: t.String(),
            machine: t.Nullable(t.String()),
          })
        ),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "Active printers a reprint may be sent to" },
    }
  )

  /**
   * The choices of Tiket's Printer filter: every printer, switched off or not.
   * The filter matches `tickets.printer_id` for any slip, and a slip printed on
   * a printer since switched off must still be findable and named. The reprint
   * dialog keeps `/printers`, which is active-only. Same grant as `/printers`
   * (`tiket` view); nothing on the printer registry is widened. Declared
   * before any `/:id` route.
   */
  .get(
    "/printers/options",
    () =>
      db
        .select({ id: schema.printers.id, name: schema.printers.name })
        .from(schema.printers)
        .orderBy(schema.printers.name),
    {
      auth: { menu: "tiket", mode: "view" },
      response: {
        200: t.Array(t.Object({ id: t.String(), name: t.String() })),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "Selection list of every printer, for the Printer filter",
        description:
          "Slim (`id`, `name`), every printer, active or not: a slip may sit on one that is switched off. A reprint chooses from `GET /v1/tickets/printers`, which is active-only.",
      },
    }
  )

  .post(
    "/:id/reprint",
    async ({ params, body, status }) => {
      const result = await reprintTicket(params.id, {
        printerId: body?.printerId,
      });
      if (result.reprinted) return { status: result.status };
      /* Each refusal names itself: a ticket that is gone, a printer that is
         not there, and printing switched off are different answers and
         different things to do about them. */
      return status(result.reason === "ticket_not_found" ? 404 : 422, {
        code: result.reason,
        message:
          result.reason === "ticket_not_found"
            ? "Tiket tidak ditemukan"
            : result.reason === "no_printer"
              ? "Mesin ini tidak punya printer aktif"
              : result.reason === "printer_not_found"
                ? "Printer yang dipilih tidak ada atau nonaktif"
                : "Pencetakan sedang dimatikan (TICKET_PRINTING)",
      });
    },
    {
      auth: { menu: "tiket", mode: "manage" },
      params: t.Object({ id: t.String({ format: "uuid" }) }),
      /* Optional, and the body itself may be absent: a reprint with no
         printer chosen goes back to the one the ticket first went to. */
      body: t.Optional(
        t.Object({ printerId: t.Optional(t.String({ format: "uuid" })) })
      ),
      response: {
        200: t.Object({
          status: t.Union([t.Literal("printed"), t.Literal("failed")]),
        }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Print a stored ticket again" },
    }
  );
