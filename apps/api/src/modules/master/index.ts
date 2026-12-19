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

import { eq, sql } from "drizzle-orm";
import { Elysia, t } from "elysia";
import {
  isMasterKind,
  type MasterKind,
  type MenuSlug,
} from "@universe/contracts";
import { requireAuth, type RouteParams } from "../../plugins/auth";
import { db } from "../../db/index";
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
  MasterImportPreviewSchema,
  MasterImportResultSchema,
  MasterKindSchema,
} from "../../libs/schemas";
import {
  CatalogueBulkDeleteResultSchema,
  CatalogueBulkDeleteSchema,
  CatalogueCreateSchema,
  CatalogueUpdateSchema,
  CatalogueDetailSchema,
  CatalogueListSchema,
  CatalogueOptionSchema,
  CatalogueQuerySchema,
} from "./schema";
import {
  CatalogueService,
  KIND_TABLES,
  catalogueRows,
  catalogueWhere,
  previewCatalogue,
  refuseForeignPositions,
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

  // === CREATE ===
  .post(
    "/:kind",
    async ({ params, body, principal, set }) => {
      await CatalogueService.create(params.kind, body, principal);
      set.status = 201;
      return ResponseToolkit.success(
        null,
        "Catalogue entry created successfully",
        201
      );
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: CatalogueCreateSchema,
      detail: {
        summary: "Create catalogue entry",
        description:
          "A new entry; a field its catalogue does not have is ignored. A blank name or code is a 422 `validation_failed`. A name the catalogue already holds, ignoring case and within the owner on departemen and jabatan, is a 422 `master_exists`; a company code already held a 422 `master_code_exists`. A company without a code is a 400 `master_code_required`; a department or position without an owner a 400 `master_parent_required`, and one whose owner does not exist a 400 `master_parent_not_found`, each on the field. A `dept` caller may add positions to their own department only: another is a 403 `position_other_department`, and a caller whose NIK matches no employee a 403 `own_department_unknown`. Requires 'manage' access to the menu of the catalogue in the path.",
      },
      response: commonResponse(t.Null(), {
        include: [201, 400, 401, 403, 422, 500],
      }),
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
      await refuseForeignPositions(
        params.kind,
        principal,
        result.accepted.map((row) => row.parsed.parentId)
      );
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
      await refuseForeignPositions(
        params.kind,
        principal,
        result.accepted.map((row) => row.parsed.parentId)
      );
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

  // === BULK DELETE ===
  // `POST /:kind/bulk-delete`, not `DELETE /:kind`: the latter reads as
  // "delete this catalogue", and bodies on DELETE are poorly supported by
  // proxies.
  .post(
    "/:kind/bulk-delete",
    async ({ params, body, principal }) => {
      const result = await CatalogueService.bulkDelete(
        params.kind,
        body.ids,
        principal
      );
      return ResponseToolkit.success(result, "Catalogue entries deleted", 200);
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: CatalogueBulkDeleteSchema,
      detail: {
        summary: "Delete several catalogue entries",
        description:
          "Deletes each entry that nothing holds and names, in `blocked`, each one still in use with how many rows hold it; an id already gone counts as deleted. Not all-or-nothing, but a `dept` caller naming one position of another department is refused whole with a 403 `position_other_department`, and a caller whose NIK matches no employee with a 403 `own_department_unknown`, before anything is deleted. Requires 'manage' access to the menu of the catalogue in the path.",
      },
      response: commonResponse(CatalogueBulkDeleteResultSchema, {
        include: [200, 400, 401, 403, 422, 500],
      }),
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

  // === UPDATE ===
  .patch(
    "/:kind/:id",
    async ({ params, body, principal }) => {
      await CatalogueService.update(params.kind, params.id, body, principal);
      return ResponseToolkit.success(
        null,
        "Catalogue entry updated successfully",
        200
      );
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
      params: t.Object({
        kind: MasterKindSchema,
        id: t.String({ format: "uuid" }),
      }),
      body: CatalogueUpdateSchema,
      detail: {
        summary: "Update catalogue entry",
        description:
          "Only the fields sent change; the owner never does, and an edit that changes nothing leaves the entry's place in the list alone. An id the catalogue does not hold is a 404 `master_not_found`. A blank name or code is a 422 `validation_failed`; a name the catalogue already holds is a 422 `master_exists`, a company code a 422 `master_code_exists`. A `dept` caller may edit positions of their own department only: another is a 403 `position_other_department`, and a caller whose NIK matches no employee a 403 `own_department_unknown`. Requires 'manage' access to the menu of the catalogue in the path.",
      },
      response: commonResponse(t.Null(), {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  )

  // === DELETE ===
  .delete(
    "/:kind/:id",
    async ({ params, principal }) => {
      await CatalogueService.delete(params.kind, params.id, principal);
      return ResponseToolkit.success(
        null,
        "Catalogue entry deleted successfully",
        200
      );
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
      params: t.Object({
        kind: MasterKindSchema,
        id: t.String({ format: "uuid" }),
      }),
      detail: {
        summary: "Delete catalogue entry",
        description:
          "An id the catalogue does not hold is a 404 `master_not_found`. An entry still in use is a 422 `master_in_use` that names what holds it. A `dept` caller may delete positions of their own department only: another is a 403 `position_other_department`, and a caller whose NIK matches no employee a 403 `own_department_unknown`. Requires 'manage' access to the menu of the catalogue in the path.",
      },
      response: commonResponse(t.Null(), {
        include: [200, 400, 401, 403, 404, 422, 500],
      }),
    }
  );
