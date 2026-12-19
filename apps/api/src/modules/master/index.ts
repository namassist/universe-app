/**
 * The ten master catalogues, behind one generic route surface (design D3).
 *
 * D1 gives each catalogue its own table, so a foreign key into it constrains
 * something real. D3 is the compromise that keeps that from multiplying
 * upwards: the tables are ten, the handlers are one. The reads are built to the
 * rules on `CatalogueService`. The writes (#302) and the sheets (#303) still
 * answer as before: for them `KIND_TABLES` resolves a `:kind` to its table, its
 * column projection, and how a reference to it is counted.
 *
 * `perusahaan` and `jabatan` are what that bought: two catalogues landed with
 * entries in the maps below and no handler of their own.
 *
 * Authorization is per catalogue, not per group: each route gives the macro a
 * function that resolves the menu of the catalogue in the path, so `manage` on
 * `kelas-unit` never creates a department. No handler checks a grant.
 */

import { eq, inArray, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  isMasterKind,
  type MasterKind,
  type MenuSlug,
} from "@universe/contracts";
import { requireAuth, type RouteParams } from "../../plugins/auth";
import { db, isForeignKeyViolation, isUniqueViolation } from "../../db/index";
import { MENU_OF_KIND } from "@domain";
import {
  commonPaginatedResponse,
  commonResponse,
  DatatableToolkit,
  MAX_IMPORT_BYTES,
  ResponseToolkit,
} from "@utils";
import { catalogueTemplate, catalogueWorkbook } from "./import";
import {
  ErrorSchema,
  MasterBulkDeleteResultSchema,
  MasterImportPreviewSchema,
  MasterImportResultSchema,
  MasterKindSchema,
  MasterRecordSchema,
} from "../../libs/schemas";
import {
  CatalogueDetailSchema,
  CatalogueListSchema,
  CatalogueOptionSchema,
  CatalogueQuerySchema,
} from "./schema";
import {
  CatalogueService,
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
  updateCatalogueRow,
  previewCatalogue,
  positionDepartments,
  positionScopeRefusal,
} from "./service";
import { XLSX_TYPE } from "../../libs/mime";

/** What narrows an export until it takes the list's own query (#303). */
const exportQuery = {
  q: t.Optional(t.String()),
  status: t.Optional(t.String()),
  description: t.Optional(t.String()),
  company: t.Optional(t.String()),
  department: t.Optional(t.String()),
  fleet: t.Optional(t.String()),
  unitKind: t.Optional(t.String()),
};

/**
 * The other menus that may read a catalogue's options, because a filter on
 * their page chooses from it. They open `/options` and nothing else.
 */
const OPTION_READERS: Partial<Record<MasterKind, MenuSlug[]>> = {
  departemen: [
    "fit-to-work",
    "roster-correction",
    "roster-data",
    "attendance",
    "tiket",
  ],
  jabatan: ["fit-to-work", "roster-data", "attendance"],
  mess: ["fit-to-work"],
  perusahaan: ["attendance"],
  "jenis-unit": ["unit-status"],
  "kelas-unit": ["unit-status"],
};

/** The catalogue in the path, or null: no catalogue, no menu, no access. */
const kindOf = ({ kind }: RouteParams): MasterKind | null =>
  typeof kind === "string" && isMasterKind(kind) ? kind : null;

/** The menu of the catalogue being opened. */
const catalogueMenu = (params: RouteParams): MenuSlug[] => {
  const kind = kindOf(params);
  return kind ? [MENU_OF_KIND[kind]] : [];
};

/** The same, plus the menus whose filters choose from that catalogue. */
const optionsMenus = (params: RouteParams): MenuSlug[] => {
  const kind = kindOf(params);
  return kind ? [MENU_OF_KIND[kind], ...(OPTION_READERS[kind] ?? [])] : [];
};

const notFound = { code: "master_not_found", message: "Data tidak ditemukan" };

const duplicate = (name: string) => ({
  code: "master_exists",
  message: `"${name}" sudah ada di master ini`,
});

export const MasterModule = new Elysia({
  prefix: "/master",
  tags: ["master"],
})
  .use(requireAuth)

  // === LIST ===
  .get(
    "/:kind",
    async ({ params, query, request }) => {
      const queryParam = DatatableToolkit.parseFilter(query, request.url);
      const result = await CatalogueService.findAll(params.kind, queryParam);

      return ResponseToolkit.success(
        result,
        "Catalogue list retrieved successfully",
        200
      );
    },
    {
      auth: { menu: catalogueMenu, mode: "view" },
      params: t.Object({ kind: MasterKindSchema }),
      query: CatalogueQuerySchema,
      detail: {
        summary: "List catalogue entries",
        description:
          "A page of one catalogue, by default the active entries first, then the latest change. `search` matches the name, and on perusahaan the code too. Each `filter[...]` names the catalogues that take it; on any other it is a 400 `filter_unknown`. A department row carries its company's name, a position row its department's name and company's code. A page past the end answers no rows with the true total. Not limited by the caller's department. Requires 'view' access to the menu of the catalogue in the path.",
      },
      response: commonPaginatedResponse(CatalogueListSchema, {
        include: [200, 400, 401, 403, 422, 500],
      }),
    }
  )

  // === OPTIONS ===
  // The fixed paths are declared before `/:kind/:id`, so a word is never read
  // as an id.
  .get(
    "/:kind/options",
    async ({ params }) => {
      const result = await CatalogueService.options(params.kind);
      return ResponseToolkit.success(
        result,
        "Catalogue options retrieved successfully",
        200
      );
    },
    {
      auth: { menu: optionsMenus, mode: "view" },
      params: t.Object({ kind: MasterKindSchema }),
      detail: {
        summary: "Catalogue options",
        description:
          "Every active entry of one catalogue, slim and unbounded, ordered by name (ADR-0012). Not limited by the caller's department. Requires 'view' access to the menu of the catalogue in the path, or to a menu whose filters choose from it: fit-to-work (departemen, jabatan, mess), roster-correction (departemen), roster-data (departemen, jabatan), attendance (departemen, jabatan, perusahaan), tiket (departemen) or unit-status (jenis-unit, kelas-unit).",
      },
      response: commonResponse(t.Array(CatalogueOptionSchema), {
        include: [200, 401, 403, 422, 500],
      }),
    }
  )

  .post(
    "/:kind",
    async ({ params, body, principal, status }) => {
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
      auth: { menu: catalogueMenu, mode: "manage" },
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
    async ({ params, query, set }) => {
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
      auth: { menu: catalogueMenu, mode: "view" },
      params: t.Object({ kind: MasterKindSchema }),
      query: t.Object(exportQuery),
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
    async ({ params, set }) => {
      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] =
        `attachment; filename="template_${params.kind}.xlsx"`;
      return new Response(new Uint8Array(await catalogueTemplate(params.kind)));
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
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
    async ({ params, body, principal, status }) => {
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
      auth: { menu: catalogueMenu, mode: "manage" },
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
    async ({ params, body, principal, status }) => {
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
      auth: { menu: catalogueMenu, mode: "manage" },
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
    async ({ params, body, principal, status }) => {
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
      auth: { menu: catalogueMenu, mode: "manage" },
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

  // === DETAIL ===
  .get(
    "/:kind/:id",
    async ({ params }) => {
      const result = await CatalogueService.findOne(params.kind, params.id);
      return ResponseToolkit.success(
        result,
        "Catalogue entry retrieved successfully",
        200
      );
    },
    {
      auth: { menu: catalogueMenu, mode: "view" },
      params: t.Object({
        kind: MasterKindSchema,
        id: t.String({ format: "uuid" }),
      }),
      detail: {
        summary: "Get catalogue entry",
        description:
          "One entry, active or not, with the fields its list row carries. An id the catalogue does not hold is a 404 `master_not_found`. Not limited by the caller's department. Requires 'view' access to the menu of the catalogue in the path.",
      },
      response: commonResponse(CatalogueDetailSchema, {
        include: [200, 401, 403, 404, 422, 500],
      }),
    }
  )

  .patch(
    "/:kind/:id",
    async ({ params, body, principal, status }) => {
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
      auth: { menu: catalogueMenu, mode: "manage" },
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
    async ({ params, principal, status }) => {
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
      auth: { menu: catalogueMenu, mode: "manage" },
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
