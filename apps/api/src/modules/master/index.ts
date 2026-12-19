/**
 * The ten master catalogues, behind one generic route surface (design D3).
 *
 * D1 gives each catalogue its own table, so a foreign key into it constrains
 * something real. D3 is the compromise that keeps that from multiplying
 * upwards: the tables are ten, the handlers are one, and `:kind` names the
 * catalogue to `CatalogueService` on every route.
 *
 * Authorization is per catalogue, not per group: each route gives the macro a
 * function that resolves the menu of the catalogue in the path, so `manage` on
 * `kelas-unit` never creates a department. No handler checks a grant.
 */

import { Elysia, t } from "elysia";
import {
  isMasterKind,
  type MasterKind,
  type MenuSlug,
} from "@universe/contracts";
import { requireAuth, type RouteParams } from "../../plugins/auth";
import { MENU_OF_KIND } from "@domain";
import {
  commonPaginatedResponse,
  commonResponse,
  DatatableToolkit,
  fileResponse,
  ResponseToolkit,
} from "@utils";
import {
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
  CatalogueExportQuerySchema,
  CatalogueImportSchema,
  CatalogueListSchema,
  CatalogueOptionSchema,
  CatalogueQuerySchema,
} from "./schema";
import { CatalogueService } from "./service";
import { XLSX_TYPE } from "../../libs/mime";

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

  // === EXPORT ===
  // The one answer not in the envelope: the body is the file.
  .get(
    "/:kind/export",
    async ({ params, query, request, set }) => {
      const queryParam = DatatableToolkit.parseFilter(query, request.url);
      const file = await CatalogueService.export(params.kind, queryParam);

      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] =
        `attachment; filename="${params.kind}.xlsx"`;
      return new Response(new Uint8Array(file));
    },
    {
      auth: { menu: catalogueMenu, mode: "view" },
      params: t.Object({ kind: MasterKindSchema }),
      query: CatalogueExportQuerySchema,
      detail: {
        summary: "Export catalogue entries",
        description:
          "Every entry of one catalogue the list's `search`, `filter[...]` and sort select, unpaged and in the list's order, as an .xlsx file its import takes back unchanged. A filter that catalogue does not have is a 400 `filter_unknown`, an unknown sort a 422. Requires 'view' access to the menu of the catalogue in the path.",
        responses: fileResponse(
          XLSX_TYPE,
          "An .xlsx whose columns are exactly what this catalogue's import accepts, the owners named in full",
          { include: [400, 401, 403, 422, 500] }
        ),
      },
    }
  )

  // === IMPORT TEMPLATE ===
  // `manage`, as the import: a template is only of use to who may import.
  .get(
    "/:kind/import/template",
    async ({ params, set }) => {
      const file = await CatalogueService.template(params.kind);

      set.headers["content-type"] = XLSX_TYPE;
      set.headers["content-disposition"] =
        `attachment; filename="template_${params.kind}.xlsx"`;
      return new Response(new Uint8Array(file));
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      detail: {
        summary: "Download a catalogue's import template",
        description:
          "A blank sheet with one catalogue's import columns and one example row, distinct from the export. Requires 'manage' access to the menu of the catalogue in the path.",
        responses: fileResponse(
          XLSX_TYPE,
          "An .xlsx with this catalogue's import columns and one example row",
          { include: [401, 403, 422, 500] }
        ),
      },
    }
  )

  // === IMPORT PREVIEW ===
  .post(
    "/:kind/import/preview",
    async ({ params, body, principal }) => {
      const result = await CatalogueService.importPreview(
        params.kind,
        body.file,
        principal
      );
      return ResponseToolkit.success(result, "Import previewed", 200);
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: CatalogueImportSchema,
      detail: {
        summary: "Preview a catalogue import",
        description:
          "Reads the file and lists its new, changed, unchanged and wrong rows, near-duplicate names among the warnings; writes nothing. A file that is not a readable workbook, has no sheet, or has unknown or missing columns is a 400 on `file` with the code `unreadable_file`, `empty_file`, `unknown_columns` or `missing_columns`. A `dept` caller's file naming a position of another department is a 403 `position_other_department`, and a caller whose NIK matches no employee a 403 `own_department_unknown`. Requires 'manage' access to the menu of the catalogue in the path.",
      },
      response: commonResponse(MasterImportPreviewSchema, {
        include: [200, 400, 401, 403, 422, 500],
      }),
    }
  )

  // === IMPORT ===
  .post(
    "/:kind/import",
    async ({ params, body, principal }) => {
      const result = await CatalogueService.import(
        params.kind,
        body.file,
        principal
      );
      return ResponseToolkit.success(result, "Import applied", 200);
    },
    {
      auth: { menu: catalogueMenu, mode: "manage" },
      params: t.Object({ kind: MasterKindSchema }),
      body: CatalogueImportSchema,
      detail: {
        summary: "Import catalogue entries",
        description:
          "Writes every row of the file or none, re-reading it rather than trusting a preview; a row that changes nothing is skipped, so an untouched export imports with zero changes, and an owner is set on a new entry only. A file with a wrong row is a 422 `import_has_errors` on `file`. A file that is not a readable workbook, has no sheet, or has unknown or missing columns is a 400 on `file` with the code `unreadable_file`, `empty_file`, `unknown_columns` or `missing_columns`. A `dept` caller's file naming a position of another department is a 403 `position_other_department`, and a caller whose NIK matches no employee a 403 `own_department_unknown`, before anything is written. Requires 'manage' access to the menu of the catalogue in the path.",
      },
      response: commonResponse(MasterImportResultSchema, {
        include: [200, 400, 401, 403, 422, 500],
      }),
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
