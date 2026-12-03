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

import { and, desc, eq, ilike, sql, type SQL } from "drizzle-orm";
import { Elysia, t, type Static } from "elysia";

import { requireAuth } from "../auth/macro";
import { nikInScope } from "../auth/scope";
import { db, schema } from "../db";
import {
  emptyFilter,
  escapeLike,
  inFilter,
  searchFilter,
} from "../list-filter";
import {
  anyOf,
  emptiness,
  MAX_SEARCH_LENGTH,
  pageOf,
  paging,
  search,
  Uuid,
} from "./list-filter";
import { localDate } from "../scheduler";
import { ErrorSchema, TicketListSchema } from "./schemas";
import { reprintTicket } from "../ticket-issue";
import { env } from "../env";

/* Both live in the stored fields rather than in columns: they are part of the
   slip, and the slip is what a reprint reproduces. A slip from before the kind
   was printed has no `role`; a spare's proof of attendance has no seat. */
const ticketRole = sql<string | null>`${schema.tickets.fields}->>'role'`;
const ticketUnit = sql<
  string | null
>`${schema.tickets.fields}->'seat'->>'unit'`;

/*
 * `t.Union([t.Literal(…)])` on every enum, never `t.Optional(t.UnionEnum([…]))`.
 *
 * The latter injects the *first* member when the field is absent, which is the
 * footgun the repo's own AGENTS.md warns about. Here it once silently filtered
 * an unfiltered request to `status=printed`, `role=standing`, `shift=day` — a
 * list that looked like a short morning rather than a broken query.
 */
const TicketListQuery = t.Object({
  date: t.Optional(t.String()),
  /** NIK or name, matched loosely — it is typed at a counter. */
  ...search(),
  /** By id, never by name: a list parameter splits on commas. */
  ...anyOf("departmentId", Uuid),
  ...emptiness("department"),
  ...anyOf("role", t.Union([t.Literal("standing"), t.Literal("spare")])),
  ...emptiness("role"),
  shift: t.Optional(t.Union([t.Literal("day"), t.Literal("night")])),
  ...anyOf(
    "status",
    t.Union([t.Literal("printed"), t.Literal("failed"), t.Literal("dry")])
  ),
  /** The unit code contains this. */
  unit: t.Optional(t.String({ maxLength: MAX_SEARCH_LENGTH })),
  /** The unit code is this, case aside. */
  unitIs: t.Optional(t.String({ maxLength: MAX_SEARCH_LENGTH })),
  ...emptiness("unit"),
  ...anyOf("printerId", Uuid),
  ...emptiness("printer"),
  ...paging(),
});

/**
 * Filtered in the database, not in the browser, and shared by the page and
 * its counts.
 *
 * The counts under the table have to answer "how many failed in *my*
 * department" — the question somebody opens this screen with — so they are
 * of the filtered set, and of all of it rather than the page on screen.
 *
 * The department is the register's, through a left join: a NIK the register
 * does not know has none, and stays in "none of" and answers "empty".
 *
 * Scope first (owner, 2026-12-02): a caller scoped to one department sees
 * that department's slips, and the filters after it only narrow, so asking
 * for another department's id finds nothing rather than widening the view.
 */
function ticketListWhere(
  scope: SQL,
  date: string,
  query: Static<typeof TicketListQuery>
): SQL | undefined {
  const tickets = schema.tickets;
  const unitIs = query.unitIs?.trim();
  return and(
    scope,
    eq(tickets.date, date),
    query.shift ? eq(tickets.shift, query.shift) : undefined,
    inFilter(tickets.status, query.status, query.statusNot),
    inFilter(
      schema.employees.departmentId,
      query.departmentId,
      query.departmentIdNot,
      { nullable: true }
    ),
    emptyFilter(schema.employees.departmentId, query.departmentEmpty),
    inFilter(ticketRole, query.role, query.roleNot, { nullable: true }),
    emptyFilter(ticketRole, query.roleEmpty),
    searchFilter([ticketUnit], query.unit),
    // ILIKE with no wildcard: equality that ignores case, taken literally.
    unitIs ? ilike(ticketUnit, escapeLike(unitIs)) : undefined,
    emptyFilter(ticketUnit, query.unitEmpty),
    inFilter(tickets.printerId, query.printerId, query.printerIdNot, {
      nullable: true,
    }),
    emptyFilter(tickets.printerId, query.printerEmpty),
    searchFilter([tickets.nik, schema.employees.name], query.q, query.qNot)
  );
}

export const ticketRoutes = new Elysia({
  prefix: "/tickets",
  tags: ["tickets"],
})
  .use(requireAuth)

  .get(
    "/",
    async ({ query, principal }) => {
      const date = query.date || localDate(new Date());
      /* Paged rather than cut: a muster day holds more than a thousand
         slips, and the old five hundred row cut dropped the earliest of
         them without saying so. */
      const { page, pageSize, offset } = pageOf(query);
      const scope = await nikInScope(principal, schema.tickets.nik);
      const where = ticketListWhere(scope, date, query);
      const ofStatus = (status: "printed" | "failed" | "dry") =>
        sql<number>`count(*) filter (where ${schema.tickets.status} = ${status})::int`;

      const rowsQuery = db
        .select({
          id: schema.tickets.id,
          nik: schema.tickets.nik,
          name: schema.employees.name,
          department: schema.departments.name,
          shift: schema.tickets.shift,
          status: schema.tickets.status,
          preview: schema.tickets.preview,
          fields: schema.tickets.fields,
          attempts: schema.tickets.attempts,
          lastError: schema.tickets.lastError,
          issuedAt: schema.tickets.createdAt,
          machine: schema.fingerprintMachines.name,
          ip: schema.tickets.ip,
          printer: schema.printers.name,
        })
        .from(schema.tickets)
        .leftJoin(
          schema.employees,
          eq(schema.employees.nik, schema.tickets.nik)
        )
        .leftJoin(
          schema.departments,
          eq(schema.departments.id, schema.employees.departmentId)
        )
        .leftJoin(
          schema.fingerprintMachines,
          eq(schema.fingerprintMachines.ip, schema.tickets.ip)
        )
        .leftJoin(
          schema.printers,
          eq(schema.printers.id, schema.tickets.printerId)
        )
        .where(where)
        /* `id` last, so two slips issued in one instant cannot trade places
           between two page requests. */
        .orderBy(desc(schema.tickets.createdAt), desc(schema.tickets.id))
        .limit(pageSize)
        .offset(offset);

      /* The joins the filters read, and no more: the employee is one row a
         NIK, so the count is of the tickets themselves. */
      const tallyQuery = db
        .select({
          total: sql<number>`count(*)::int`,
          printed: ofStatus("printed"),
          failed: ofStatus("failed"),
          dry: ofStatus("dry"),
        })
        .from(schema.tickets)
        .leftJoin(
          schema.employees,
          eq(schema.employees.nik, schema.tickets.nik)
        )
        .where(where);

      /* The picker's options come from the whole day, not from the filtered
         rows — otherwise choosing a department empties the list you would use
         to choose a different one. The day the caller may see, though: a
         department caller is offered their own. */
      const departmentsQuery = db
        .selectDistinct({
          id: schema.departments.id,
          name: schema.departments.name,
        })
        .from(schema.tickets)
        .innerJoin(
          schema.employees,
          eq(schema.employees.nik, schema.tickets.nik)
        )
        .innerJoin(
          schema.departments,
          eq(schema.departments.id, schema.employees.departmentId)
        )
        .where(and(scope, eq(schema.tickets.date, date)))
        .orderBy(schema.departments.name);

      const [rows, [tally], departments] = await Promise.all([
        rowsQuery,
        tallyQuery,
        departmentsQuery,
      ]);

      const shaped = rows.map((r) => {
        const fields = r.fields as {
          at: string;
          seat: { unit: string } | null;
          role?: "standing" | "spare";
        };
        return {
          id: r.id,
          nik: r.nik,
          name: r.name ?? null,
          department: r.department ?? null,
          shift: r.shift,
          /* Null on a slip printed before the line existed, which the screen
             shows as a dash rather than guessing. */
          role: fields.role ?? null,
          status: r.status,
          at: fields.at,
          unit: fields.seat?.unit ?? null,
          machine: r.machine ?? r.ip,
          printer: r.printer ?? null,
          attempts: r.attempts,
          lastError: r.lastError,
          preview: r.preview,
          issuedAt: r.issuedAt.toISOString(),
        };
      });

      return {
        date,
        printed: tally?.printed ?? 0,
        failed: tally?.failed ?? 0,
        dry: tally?.dry ?? 0,
        printing: env.TICKET_PRINTING,
        departments,
        rows: shaped,
        total: tally?.total ?? 0,
        page,
        pageSize,
      };
    },
    {
      auth: { menu: "tiket", mode: "view" },
      /*
       * `t.Union([t.Literal(…)])` on every optional enum, never
       * `t.Optional(t.UnionEnum([…]))`.
       *
       * The latter injects the *first* member when the field is absent, which
       * is the footgun the repo's own AGENTS.md warns about. Here it silently
       * filtered an unfiltered request to `status=printed`, `role=standing`,
       * `shift=day` — a list that looked like a short morning rather than a
       * broken query.
       */
      query: TicketListQuery,
      response: {
        200: TicketListSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: { summary: "Tickets issued on one date" },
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

  .post(
    "/:id/reprint",
    async ({ params, body, principal, status }) => {
      /* A slip outside the caller's scope is one they cannot see, so it is
         not there for them either: the same 404 as a slip that is gone. */
      const [visible] = await db
        .select({ id: schema.tickets.id })
        .from(schema.tickets)
        .where(
          and(
            eq(schema.tickets.id, params.id),
            await nikInScope(principal, schema.tickets.nik)
          )
        );
      const result = visible
        ? await reprintTicket(params.id, {
            printerId: body?.printerId,
          })
        : ({ reprinted: false, reason: "ticket_not_found" } as const);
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
