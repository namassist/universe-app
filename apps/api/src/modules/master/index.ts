/**
 * The eleven master catalogues, behind one generic route surface (design D3).
 *
 * D1 gives each catalogue its own table, so a foreign key into it constrains
 * something real. D3 is the compromise that keeps that from multiplying
 * upwards: the tables are eleven, the handlers are one. `KIND_TABLES` resolves a
 * `:kind` to its table, its column projection, and how a reference to it is
 * counted, and the handler body is written once.
 *
 * `perusahaan` and `jabatan` are what that bought: two catalogues landed with
 * entries in the maps below and no handler of their own.
 *
 * Authorization is per catalogue, not per group. The macro can only gate on a
 * statically declared menu list, so the route declares all eleven and the
 * handler then narrows to the *requested* one — the same shape `modules/muster/devices.ts`
 * uses to stop a fleet-board grant revoking an attendance TV. Declaring the
 * union alone would let `manage` on `kelas-unit` create a department.
 */

import { eq, inArray, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import { type MasterKind } from "@universe/contracts";
import { requireAuth } from "../../plugins/auth";
import { db, isForeignKeyViolation, isUniqueViolation } from "../../db/index";
import { holds, MENU_OF_KIND } from "@domain";
import { MAX_IMPORT_BYTES } from "@utils";
import { catalogueTemplate, catalogueWorkbook } from "./import";
import {
  ErrorSchema,
  MasterBulkDeleteResultSchema,
  MasterImportPreviewSchema,
  MasterImportResultSchema,
  MasterKindSchema,
  MasterOptionSchema,
  MasterPageSchema,
  MasterRecordSchema,
} from "../../libs/schemas";
import {
  MASTER_MENUS,
  UnitKindInput,
  KIND_TABLES,
  totalOf,
  describeReferences,
  projection,
  type CatalogueRow,
  toRecord,
  parentExists,
  catalogueRows,
  catalogueWhere,
  cataloguePage,
  catalogueOptions,
  updateCatalogueRow,
  previewCatalogue,
  positionDepartments,
  positionScopeRefusal,
} from "./service";
import { XLSX_TYPE } from "../../libs/mime";

const forbidden = (kind: MasterKind) => ({
  code: "forbidden",
  message: `Tidak punya akses ke master ${MENU_OF_KIND[kind]}`,
});

/**
 * What narrows a catalogue list: the search and the filter fields, nothing
 * about paging. The list and the export both take exactly this.
 */
const listQuery = {
  q: t.Optional(t.String()),
  status: t.Optional(t.String()),
  description: t.Optional(t.String()),
  company: t.Optional(t.String()),
  department: t.Optional(t.String()),
  fleet: t.Optional(t.String()),
  unitKind: t.Optional(t.String()),
};

/** The catalogues Monitoring FTW's filters choose from, readable with `fit-to-work` view. */
const FTW_OPTION_KINDS: readonly MasterKind[] = [
  "departemen",
  "jabatan",
  "mess",
];

/** The one catalogue Koreksi Roster's Departemen filter chooses from, readable with `roster-correction` view. */
const ROSTER_CORRECTION_OPTION_KINDS: readonly MasterKind[] = ["departemen"];

/** Roster Data's Departemen and Roster Detail's Jabatan filters, readable with `roster-data` view. */
const ROSTER_DATA_OPTION_KINDS: readonly MasterKind[] = [
  "departemen",
  "jabatan",
];

/** Attendance's Departemen, Jabatan and Perusahaan filters, readable with `attendance` view. */
const ATTENDANCE_OPTION_KINDS: readonly MasterKind[] = [
  "departemen",
  "jabatan",
  "perusahaan",
];
/** Tiket's Departemen filter, readable with `tiket` view. */
const TIKET_OPTION_KINDS: readonly MasterKind[] = ["departemen"];

/** Status Unit's Jenis and Kelas filters, readable with `unit-status` view. */
const UNIT_STATUS_OPTION_KINDS: readonly MasterKind[] = [
  "jenis-unit",
  "kelas-unit",
];

const notFound = { code: "master_not_found", message: "Data tidak ditemukan" };

const duplicate = (name: string) => ({
  code: "master_exists",
  message: `"${name}" sudah ada di master ini`,
});

export const masterRoutes = new Elysia({
  prefix: "/master",
  tags: ["master"],
})
  .use(requireAuth)

  .get(
    "/:kind",
    async ({ params, query, permissions, status }) => {
      if (!holds(permissions, params.kind, "view"))
        return status(403, forbidden(params.kind));
      return cataloguePage(params.kind, query);
    },
    {
      auth: { menu: MASTER_MENUS, mode: "view" },
      params: t.Object({ kind: MasterKindSchema }),
      query: t.Object({
        ...listQuery,
        page: t.Optional(t.Integer({ minimum: 1 })),
        pageSize: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
      }),
      response: {
        200: MasterPageSchema,
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "A page of a master catalogue",
        description:
          "Paged (ADR-0012): no unbounded mode. A page past the end answers no rows and the true total. `status` is `operator.value` (ADR-0013).",
      },
    }
  )

  /* The selection list, beside the list read. Declared before /:kind/:id. */
  .get(
    "/:kind/options",
    async ({ params, permissions, status }) => {
      /* Monitoring FTW's Departemen, Jabatan and Mess filters (spec #166): the
         `fit-to-work` view grant opens those three choices without widening a
         catalogue grant. */
      const forFtwFilter =
        FTW_OPTION_KINDS.includes(params.kind) &&
        permissions["fit-to-work"] !== undefined;
      /* Koreksi Roster's Departemen filter (spec #174): the same, for one
         catalogue. */
      const forCorrectionFilter =
        ROSTER_CORRECTION_OPTION_KINDS.includes(params.kind) &&
        permissions["roster-correction"] !== undefined;
      /* Roster Data's Departemen filter and Roster Detail's Jabatan filter
         (spec #174): `roster-data` view opens those choices, nothing else. */
      const forRosterDataFilter =
        ROSTER_DATA_OPTION_KINDS.includes(params.kind) &&
        permissions["roster-data"] !== undefined;
      /* Attendance's Departemen, Jabatan and Perusahaan filters (spec #183):
         `attendance` view opens those three choices, nothing else. */
      const forAttendanceFilter =
        ATTENDANCE_OPTION_KINDS.includes(params.kind) &&
        permissions.attendance !== undefined;
      /* Tiket's Departemen filter (spec #183): `tiket` view opens that one
         choice, nothing else. */
      const forTiketFilter =
        TIKET_OPTION_KINDS.includes(params.kind) &&
        permissions["tiket"] !== undefined;
      /* Status Unit's Jenis and Kelas filters (spec #191): `unit-status` view
         opens those two choices, nothing else. */
      const forUnitStatusFilter =
        UNIT_STATUS_OPTION_KINDS.includes(params.kind) &&
        permissions["unit-status"] !== undefined;
      if (
        !forFtwFilter &&
        !forCorrectionFilter &&
        !forRosterDataFilter &&
        !forAttendanceFilter &&
        !forTiketFilter &&
        !forUnitStatusFilter &&
        !holds(permissions, params.kind, "view")
      )
        return status(403, forbidden(params.kind));
      return catalogueOptions(params.kind);
    },
    {
      auth: {
        menu: [
          ...MASTER_MENUS,
          "fit-to-work",
          "roster-correction",
          "roster-data",
          "attendance",
          "tiket",
          "unit-status",
        ],
        mode: "view",
      },
      params: t.Object({ kind: MasterKindSchema }),
      response: {
        200: t.Array(MasterOptionSchema),
        401: ErrorSchema,
        403: ErrorSchema,
      },
      detail: {
        summary: "Selection list of a master catalogue",
        description:
          "Active entries only, slim, unbounded (ADR-0012). Department scope is ignored, as for the list read.",
      },
    }
  )

  .post(
    "/:kind",
    async ({ params, body, permissions, principal, status }) => {
      if (!holds(permissions, params.kind, "manage"))
        return status(403, forbidden(params.kind));
      const refusal = await positionScopeRefusal(params.kind, principal, [
        body.departmentId,
      ]);
      if (refusal) return status(403, refusal);

      const config = KIND_TABLES[params.kind];
      const name = body.name.trim();
      if (!name)
        return status(422, {
          code: "validation_failed",
          message: "Nama tidak boleh kosong",
        });
      const code = body.code?.trim();
      if (config.hasCode && !code)
        return status(422, {
          code: "validation_failed",
          message: "Kode wajib diisi",
        });

      // Refused here as well as by the foreign key, because the two answers are
      // different: the constraint says a write failed, this says which field
      // the operator has to fix.
      const parentId = config.parent
        ? body[config.parent.field]?.trim()
        : undefined;
      if (config.parent) {
        if (!parentId)
          return status(422, {
            code: "validation_failed",
            message: `${config.parent.label} wajib dipilih`,
          });
        if (!(await parentExists(config.parent, parentId)))
          return status(422, {
            code: "validation_failed",
            message: `${config.parent.label} yang dipilih tidak ada di master`,
          });
      }

      try {
        const [row] = (await db
          .insert(config.table)
          .values({
            name,
            active: body.active ?? true,
            ...(config.extra === "description"
              ? { description: body.description?.trim() ?? "" }
              : {}),
            ...(config.hasCode ? { code } : {}),
            ...(config.hasFleetFlag
              ? { fleetAllocation: body.fleetAllocation ?? false }
              : {}),
            ...(config.hasUnitKind ? { kind: body.unitKind ?? "other" } : {}),
            ...(config.parent ? { [config.parent.field]: parentId } : {}),
          })
          .returning(projection(config))) as CatalogueRow[];
        return status(201, toRecord(row!));
      } catch (error) {
        // The unique index is over lower(name), so this is exactly the
        // case-insensitive duplicate the catalogue refuses (design D11) — now
        // scoped to the parent where there is one, so two companies may each
        // have an `HRM` and neither may have two.
        if (isUniqueViolation(error)) return status(409, duplicate(name));
        throw error;
      }
    },
    {
      auth: { menu: MASTER_MENUS, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: t.Object({
        name: t.String({ minLength: 1 }),
        description: t.Optional(t.String()),
        active: t.Optional(t.Boolean()),
        code: t.Optional(t.String()),
        fleetAllocation: t.Optional(t.Boolean()),
        unitKind: t.Optional(UnitKindInput),
        companyId: t.Optional(t.String({ format: "uuid" })),
        departmentId: t.Optional(t.String({ format: "uuid" })),
      }),
      response: {
        201: MasterRecordSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        409: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Create a master catalogue record" },
    }
  )

  /* ----------------------------------------------------------- export
     Declared before /:kind/:id so "export" is never parsed as a record id. */

  .get(
    "/:kind/export",
    async ({ params, query, permissions, set, status }) => {
      if (!holds(permissions, params.kind, "view"))
        return status(403, forbidden(params.kind));

      const config = KIND_TABLES[params.kind];
      // The list's where clause, so the sheet is the list without its paging.
      const rows = await catalogueRows(
        params.kind,
        config,
        catalogueWhere(params.kind, query)
      );
      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] =
        `attachment; filename="${params.kind}.xlsx"`;
      return new Response(
        new Uint8Array(await catalogueWorkbook(params.kind, config.extra, rows))
      );
    },
    {
      auth: { menu: MASTER_MENUS, mode: "view" },
      params: t.Object({ kind: MasterKindSchema }),
      query: t.Object(listQuery),
      // Described by hand rather than with a `response` schema: the body is a
      // binary workbook, and TypeBox would try to validate it as an object.
      detail: {
        summary:
          "Export the catalogue entries the screen shows for this search and Status, as a spreadsheet",
        responses: {
          200: {
            description:
              "An .xlsx whose columns are exactly what this kind's import accepts",
            content: {
              [XLSX_TYPE]: { schema: { type: "string", format: "binary" } },
            },
          },
          401: { description: "No session" },
          403: { description: "Lacks view on this catalogue's menu" },
        },
      },
    }
  )

  /**
   * The blank template, distinct from the export above.
   *
   * `manage` rather than `view`, matching the account template: a template is
   * only useful to someone who may import, and the account import already sets
   * that precedent.
   */
  .get(
    "/:kind/import/template",
    async ({ params, permissions, set, status }) => {
      if (!holds(permissions, params.kind, "manage"))
        return status(403, forbidden(params.kind));
      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] =
        `attachment; filename="template_${params.kind}.xlsx"`;
      return new Response(new Uint8Array(await catalogueTemplate(params.kind)));
    },
    {
      auth: { menu: MASTER_MENUS, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      // Described by hand: the body is a binary workbook, and a TypeBox
      // `response` schema would try to validate it as an object.
      detail: {
        summary: "Download this catalogue's import template (.xlsx)",
        responses: {
          200: {
            description:
              "An .xlsx with this kind's import columns and one example row",
            content: {
              [XLSX_TYPE]: { schema: { type: "string", format: "binary" } },
            },
          },
          401: { description: "No session" },
          403: { description: "Lacks manage on this catalogue's menu" },
        },
      },
    }
  )

  .post(
    "/:kind/import/preview",
    async ({ params, body, permissions, principal, status }) => {
      if (!holds(permissions, params.kind, "manage"))
        return status(403, forbidden(params.kind));
      const result = await previewCatalogue(params.kind, body.file);
      if ("code" in result) return status(422, result);
      const refusal = await positionScopeRefusal(
        params.kind,
        principal,
        result.accepted.map((row) => row.parsed.parentId)
      );
      if (refusal) return status(403, refusal);
      return result.preview;
    },
    {
      auth: { menu: MASTER_MENUS, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: t.Object({ file: t.File({ maxSize: MAX_IMPORT_BYTES }) }),
      response: {
        200: MasterImportPreviewSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: {
        summary: "Preview a catalogue import — writes nothing",
      },
    }
  )

  .post(
    "/:kind/import",
    async ({ params, body, permissions, principal, status }) => {
      if (!holds(permissions, params.kind, "manage"))
        return status(403, forbidden(params.kind));

      // Re-parsed rather than trusting a preview handed back by the client: the
      // preview the caller saw is advisory, this parse is what gets written.
      const result = await previewCatalogue(params.kind, body.file);
      if ("code" in result) return status(422, result);
      // Every row the file would write, checked before the first one is: a
      // `dept` caller's sheet naming another department refuses the whole file.
      const refusal = await positionScopeRefusal(
        params.kind,
        principal,
        result.accepted.map((row) => row.parsed.parentId)
      );
      if (refusal) return status(403, refusal);
      if (result.preview.errorCount > 0)
        return status(422, {
          code: "validation_failed",
          message: `${result.preview.errorCount} baris masih bermasalah`,
        });

      const config = KIND_TABLES[params.kind];
      let created = 0;
      let updated = 0;

      // One transaction for the whole file (design D10). A partially applied
      // import of a thousand rows is worse than a rejected one, because the
      // operator cannot tell which half landed.
      await db.transaction(async (tx) => {
        for (const row of result.accepted) {
          const values: Record<string, unknown> = {
            updatedAt: sql`now()`,
            name: row.parsed.name,
            active: row.parsed.active,
            ...(config.extra === "description"
              ? { description: row.parsed.description ?? "" }
              : {}),
            ...(config.hasCode ? { code: row.parsed.code } : {}),
            ...(config.hasFleetFlag
              ? { fleetAllocation: row.parsed.fleetAllocation }
              : {}),
            ...(config.hasUnitKind ? { kind: row.parsed.kind } : {}),
            // Written on insert only. An import that moved a department to
            // another company would move everyone in it, which is not
            // something a spreadsheet should be able to say in passing — the
            // parser matches on the pair, so a changed owner reads as a new
            // row rather than as a move.
            ...(config.parent && !row.current
              ? { [config.parent.field]: row.parsed.parentId }
              : {}),
          };
          if (row.current) {
            // An unchanged row is skipped rather than rewritten, which is what
            // makes re-importing an untouched export report zero changed.
            if (!row.changed) continue;
            await tx
              .update(config.table)
              .set(values)
              .where(eq(config.table.id, row.current.id));
            updated++;
          } else {
            await tx.insert(config.table).values(values);
            created++;
          }
        }
      });

      // `mastersCreated` is the unit import's concern — a catalogue import has
      // no references to satisfy, so it never creates anything but its own rows.
      return { created, updated, mastersCreated: 0 };
    },
    {
      auth: { menu: MASTER_MENUS, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: t.Object({ file: t.File({ maxSize: MAX_IMPORT_BYTES }) }),
      response: {
        200: MasterImportResultSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Apply a previewed catalogue import" },
    }
  )

  /**
   * Delete a hand-picked selection — deliberately *not* all-or-nothing.
   *
   * The import above commits in one transaction because an operator cannot tell
   * which half of a thousand-row file landed. That reasoning does not carry
   * here: these rows were picked by hand, and the response names every one that
   * was refused. Rolling the whole selection back because a single entry is
   * still referenced would make deleting nine unused records depend on finding
   * the tenth by trial.
   *
   * Hence one statement per id rather than a single `delete … in (…)`: in
   * Postgres a foreign-key violation aborts the surrounding transaction, so a
   * set delete can only ever be all-or-nothing. The per-id loop is what buys
   * partial success, and the cost is bounded by `maxItems`.
   *
   * `POST /:kind/bulk-delete`, not `DELETE /:kind`: the latter reads as "delete
   * this catalogue", and bodies on DELETE are poorly supported by proxies.
   */
  .post(
    "/:kind/bulk-delete",
    async ({ params, body, permissions, principal, status }) => {
      if (!holds(permissions, params.kind, "manage"))
        return status(403, forbidden(params.kind));

      const config = KIND_TABLES[params.kind];
      // Distinct, so a client that sends the same id twice cannot inflate the
      // count it gets back.
      const ids = [...new Set(body.ids)];
      // One foreign id refuses the whole selection, before anything is deleted.
      const refusal =
        params.kind === "jabatan"
          ? await positionScopeRefusal(
              params.kind,
              principal,
              await positionDepartments(ids)
            )
          : null;
      if (refusal) return status(403, refusal);

      const existing = (await db
        .select({ id: config.table.id, name: config.table.name })
        .from(config.table)
        .where(inArray(config.table.id, ids))) as {
        id: string;
        name: string;
      }[];
      const nameById = new Map(existing.map((r) => [r.id, r.name]));

      let deleted = 0;
      const blocked: { id: string; name: string; references: number }[] = [];

      for (const id of ids) {
        const name = nameById.get(id);
        // Already gone — a concurrent delete, or a list the caller had open for
        // a while. The end state asked for holds, so it counts as deleted
        // rather than as a 404 that would make the whole call look failed.
        if (name === undefined) {
          deleted++;
          continue;
        }
        try {
          await db.delete(config.table).where(eq(config.table.id, id));
          deleted++;
        } catch (error) {
          if (!isForeignKeyViolation(error)) throw error;
          blocked.push({
            id,
            name,
            references: totalOf((await config.countReferences?.(id)) ?? []),
          });
        }
      }

      return { deleted, blocked };
    },
    {
      auth: { menu: MASTER_MENUS, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: t.Object({
        ids: t.Array(t.String({ format: "uuid" }), {
          minItems: 1,
          maxItems: 200,
        }),
      }),
      response: {
        200: MasterBulkDeleteResultSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Delete several master catalogue records at once" },
    }
  )

  .patch(
    "/:kind/:id",
    async ({ params, body, permissions, principal, status }) => {
      if (!holds(permissions, params.kind, "manage"))
        return status(403, forbidden(params.kind));
      const refusal =
        params.kind === "jabatan"
          ? await positionScopeRefusal(
              params.kind,
              principal,
              await positionDepartments([params.id])
            )
          : null;
      if (refusal) return status(403, refusal);

      const config = KIND_TABLES[params.kind];
      const name = body.name?.trim();
      if (body.name !== undefined && !name)
        return status(422, {
          code: "validation_failed",
          message: "Nama tidak boleh kosong",
        });

      const changes = {
        ...(name !== undefined ? { name } : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(config.extra === "description" && body.description !== undefined
          ? { description: body.description.trim() }
          : {}),
        ...(config.hasCode && body.code !== undefined
          ? { code: body.code.trim() }
          : {}),
        ...(config.hasFleetFlag && body.fleetAllocation !== undefined
          ? { fleetAllocation: body.fleetAllocation }
          : {}),
        ...(config.hasUnitKind && body.unitKind !== undefined
          ? { kind: body.unitKind }
          : {}),
        // The parent is deliberately absent: see `ParentConfig`. A
        // department that landed under the wrong company is corrected by
        // creating the right one and deleting the wrong one, which the
        // reference check will refuse if anyone is already in it — and
        // that refusal is the point.
      };

      // An edit that named only fields this kind does not hold has nothing
      // to write: a 200 with the record as it stands, not a 500. The same
      // goes for an edit that sets what is already stored.
      try {
        const row = await updateCatalogueRow(config, params.id, changes);
        if (!row) return status(404, notFound);
        return toRecord(row);
      } catch (error) {
        if (isUniqueViolation(error)) return status(409, duplicate(name ?? ""));
        throw error;
      }
    },
    {
      auth: { menu: MASTER_MENUS, mode: "manage" },
      params: t.Object({
        kind: MasterKindSchema,
        id: t.String({ format: "uuid" }),
      }),
      body: t.Object({
        name: t.Optional(t.String()),
        description: t.Optional(t.String()),
        active: t.Optional(t.Boolean()),
        code: t.Optional(t.String()),
        fleetAllocation: t.Optional(t.Boolean()),
        unitKind: t.Optional(UnitKindInput),
      }),
      response: {
        200: MasterRecordSchema,
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
        422: ErrorSchema,
      },
      detail: { summary: "Edit a master catalogue record" },
    }
  )

  .delete(
    "/:kind/:id",
    async ({ params, permissions, principal, status }) => {
      if (!holds(permissions, params.kind, "manage"))
        return status(403, forbidden(params.kind));
      const refusal =
        params.kind === "jabatan"
          ? await positionScopeRefusal(
              params.kind,
              principal,
              await positionDepartments([params.id])
            )
          : null;
      if (refusal) return status(403, refusal);

      const config = KIND_TABLES[params.kind];
      try {
        const [row] = await db
          .delete(config.table)
          .where(eq(config.table.id, params.id))
          .returning({ id: config.table.id });
        if (!row) return status(404, notFound);
        return { ok: true };
      } catch (error) {
        if (!isForeignKeyViolation(error)) throw error;
        // The database already refused it; the counts are read only to say by
        // what, which is the difference between "cannot delete" and a message
        // an operator can act on. A department can now be held by units and by
        // employees at once, so the message names both rather than a total.
        const counts = (await config.countReferences?.(params.id)) ?? [];
        return status(409, {
          code: "master_in_use",
          message: `Masih dipakai oleh ${describeReferences(counts)} — nonaktifkan saja bila sudah tidak terpakai`,
        });
      }
    },
    {
      auth: { menu: MASTER_MENUS, mode: "manage" },
      params: t.Object({
        kind: MasterKindSchema,
        id: t.String({ format: "uuid" }),
      }),
      response: {
        200: t.Object({ ok: t.Boolean() }),
        401: ErrorSchema,
        403: ErrorSchema,
        404: ErrorSchema,
        409: ErrorSchema,
      },
      detail: { summary: "Delete a master catalogue record" },
    }
  );
