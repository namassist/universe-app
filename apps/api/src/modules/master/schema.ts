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
