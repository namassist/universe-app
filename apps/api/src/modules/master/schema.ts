import { t } from "elysia";
import { UNIT_KINDS } from "@universe/contracts";
import {
  catalogueDefaultSort,
  catalogueFilterableFields,
  catalogueFilterExample,
  catalogueFilterNote,
  catalogueSortableFields,
} from "@repositories";
import { datatableQueryParams } from "@types";
import { MAX_IMPORT_BYTES } from "@utils";

import {
  MasterKindSchema,
  type Assert,
  type IsExact,
} from "../../libs/schemas";

/** The catalogue a route acts on, named in its path. */
export const CatalogueParamsSchema = t.Object({ kind: MasterKindSchema });

/** One entry of the catalogue a route acts on. */
export const CatalogueEntryParamsSchema = t.Object({
  kind: MasterKindSchema,
  id: t.String({ format: "uuid" }),
});

/**
 * The list's query: paging, search, sort and every filter any catalogue has,
 * each naming the catalogues that take it. The repository refuses the others.
 */
export const CatalogueQuerySchema = datatableQueryParams({
  sortFields: catalogueSortableFields,
  filterFields: catalogueFilterableFields,
  defaultSort: catalogueDefaultSort,
  filterExample: catalogueFilterExample,
  filterNote: catalogueFilterNote,
});

/**
 * The export's query: the list's own, without its paging, so the file holds
 * every entry the search, the filters and the sort select.
 */
export const CatalogueExportQuerySchema = t.Omit(CatalogueQuerySchema, [
  "page",
  "perPage",
]);

/** What an entry of every catalogue has. */
const entryFields = {
  id: t.String({
    format: "uuid",
    description: "The entry's id",
    examples: ["5f0c9a52-7d1e-4b36-8a44-1c2b9e7d3f60"],
  }),
  name: t.String({
    description:
      "The entry's name; on kelas-unit, simper and kode-simper this is its code",
    examples: ["MINING OPERATION"],
  }),
  active: t.Boolean({
    description:
      "Offered for new choices; an inactive entry stays on the records that hold it",
    examples: [true],
  }),
  createdAt: t.String({
    description: "When the entry was created, an ISO timestamp",
    examples: ["2026-12-18T01:30:00.000Z"],
  }),
};

const description = t.String({
  description: "What the entry is for; empty when none was written",
  examples: ["Produksi dan hauling"],
});

const companyId = t.String({
  format: "uuid",
  description: "The company the department belongs to",
  examples: ["0b7e3c1a-4f2d-4c8e-9a51-2d6f0e9b7c43"],
});

const departmentId = t.String({
  format: "uuid",
  description: "The department the position belongs to",
  examples: ["c1d7a2f4-93b0-4e6a-b5c8-6e0f1a2b3c4d"],
});

const companyCode = t.String({
  description: "The short code the site refers to the company by",
  examples: ["UDU"],
});

/** model-unit, merk-unit and mess: a name and nothing more. */
const NamedListSchema = t.Object(entryFields);

/** kelas-unit, simper and kode-simper. */
const DescribedListSchema = t.Object({ ...entryFields, description });

/** jenis-unit. */
const UnitTypeListSchema = t.Object({
  ...entryFields,
  unitKind: t.UnionEnum(UNIT_KINDS, {
    description: "How the phone draws the type's units",
    examples: ["excavator"],
  }),
});

/** perusahaan. */
const CompanyListSchema = t.Object({
  ...entryFields,
  code: companyCode,
  description,
});

/** departemen: with its company's name, so a screen needs no second read. */
const DepartmentListSchema = t.Object({
  ...entryFields,
  companyId,
  companyName: t.String({
    description: "That company's name",
    examples: ["PT Usaha Dua Utama"],
  }),
  description,
});

/** jabatan: with the names of its department and that department's company. */
const PositionListSchema = t.Object({
  ...entryFields,
  departmentId,
  departmentName: t.String({
    description: "That department's name",
    examples: ["MINING OPERATION"],
  }),
  companyCode,
  description,
  fleetAllocation: t.Boolean({
    description: "Whether someone in this position is allocated a unit",
    examples: [true],
  }),
});

/**
 * One row of a catalogue's list, one shape per group of catalogues, so the
 * document says which catalogue has which field. The order is load-bearing:
 * Elysia keeps the first shape that matches and strips what it does not name,
 * and a row also matches every shape poorer than its own. The richer come first.
 */
export const CatalogueListSchema = t.Union(
  [
    UnitTypeListSchema,
    PositionListSchema,
    DepartmentListSchema,
    CompanyListSchema,
    DescribedListSchema,
    NamedListSchema,
  ],
  { description: "One entry, with the fields its catalogue has" }
);

/** One entry by its id: the list's row. */
export const CatalogueDetailSchema = CatalogueListSchema;

/** One choice of the selection list: what a picker needs and nothing else. */
export const CatalogueOptionSchema = t.Object({
  id: entryFields.id,
  name: entryFields.name,
  companyId: t.Optional(companyId),
  departmentId: t.Optional(departmentId),
  description: t.Optional(
    t.String({
      description:
        "simper only: the picker labels an entry `NAME — description`",
      examples: ["Izin mengoperasikan unit tambang"],
    })
  ),
});

/** Text a write keeps: at least one character that is not a space. */
const filled = { minLength: 1, pattern: "\\S" };

/**
 * A unit type's kind as a write names it. Spelled out rather than
 * `t.UnionEnum(UNIT_KINDS)`: an absent `t.UnionEnum` field is filled with its
 * first value, so an edit of the name alone would redraw the type as a rear
 * dump truck. The assertion below stops the build if the list drifts.
 */
const UnitKindUnion = t.Union(
  [
    t.Literal("rear-dump-truck"),
    t.Literal("dump-truck"),
    t.Literal("excavator"),
    t.Literal("dozer"),
    t.Literal("grader"),
    t.Literal("manhaul"),
    t.Literal("water-truck"),
    t.Literal("other"),
  ],
  {
    description: "jenis-unit only: how the phone draws the type's units",
    examples: ["excavator"],
  }
);

/* eslint-disable-next-line @typescript-eslint/no-unused-vars -- referenced by nothing on purpose: it only stops compiling on a drift */
type _UnitKindInSync = Assert<
  IsExact<(typeof UnitKindUnion)["static"], (typeof UNIT_KINDS)[number]>
>;

/** What a write may set on an entry; a field its catalogue lacks is ignored. */
const writableFields = {
  description: t.Optional(
    t.String({
      description:
        "What the entry is for; only kelas-unit, simper, kode-simper, perusahaan, departemen and jabatan keep it",
      examples: ["Produksi dan hauling"],
    })
  ),
  active: t.Optional(
    t.Boolean({
      description:
        "Offered for new choices; true when a new entry leaves it out",
      examples: [true],
    })
  ),
  code: t.Optional(
    t.String({
      ...filled,
      description:
        "perusahaan only, where a new entry needs it: the short code, unique ignoring case",
      examples: ["UDU"],
    })
  ),
  fleetAllocation: t.Optional(
    t.Boolean({
      description:
        "jabatan only: whether someone in this position is allocated a unit; false when a new one leaves it out",
      examples: [true],
    })
  ),
  unitKind: t.Optional(UnitKindUnion),
};

/** A new entry: a name, and the owner on departemen and jabatan. */
export const CatalogueCreateSchema = t.Object({
  name: t.String({
    ...filled,
    description:
      "The entry's name, unique ignoring case within its catalogue, or within its owner on departemen and jabatan",
    examples: ["MINING OPERATION"],
  }),
  ...writableFields,
  companyId: t.Optional(
    t.String({
      format: "uuid",
      description: "departemen only, where it is required: the owning company",
      examples: ["0b7e3c1a-4f2d-4c8e-9a51-2d6f0e9b7c43"],
    })
  ),
  departmentId: t.Optional(
    t.String({
      format: "uuid",
      description: "jabatan only, where it is required: the owning department",
      examples: ["c1d7a2f4-93b0-4e6a-b5c8-6e0f1a2b3c4d"],
    })
  ),
});

/**
 * A change to an entry: only what is sent changes. The owner is not a field
 * here, so an edit never moves an entry to another one.
 */
export const CatalogueUpdateSchema = t.Object({
  name: t.Optional(
    t.String({
      ...filled,
      description:
        "The entry's name, unique ignoring case within its catalogue, or within its owner on departemen and jabatan",
      examples: ["MINING OPERATION"],
    })
  ),
  ...writableFields,
});

/** The entries to delete at once. */
export const CatalogueBulkDeleteSchema = t.Object({
  ids: t.Array(
    t.String({
      format: "uuid",
      description: "An entry's id",
      examples: ["5f0c9a52-7d1e-4b36-8a44-1c2b9e7d3f60"],
    }),
    {
      minItems: 1,
      maxItems: 200,
      description: "The entries to delete; one named twice counts once",
    }
  ),
});

/**
 * What a bulk delete did. `deleted` and `blocked` together count every
 * distinct id asked for; an id already gone counts as deleted.
 */
export const CatalogueBulkDeleteResponseSchema = t.Object({
  deleted: t.Integer({
    description: "The entries deleted, those already gone included",
    examples: [9],
  }),
  blocked: t.Array(
    t.Object({
      id: entryFields.id,
      name: entryFields.name,
      references: t.Integer({
        description: "How many rows still point at the entry",
        examples: [3],
      }),
    }),
    { description: "The entries still in use, which were kept" }
  ),
});

/** A spreadsheet to import, at most `MAX_IMPORT_BYTES`. */
export const CatalogueImportSchema = t.Object({
  file: t.File({
    maxSize: MAX_IMPORT_BYTES,
    description:
      "An .xlsx whose first sheet has the catalogue's import columns, as its template and export do",
  }),
});
