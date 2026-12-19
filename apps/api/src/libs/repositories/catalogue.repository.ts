/**
 * The ten master catalogues behind one repository: every method takes the
 * catalogue it reads or writes, and `CATALOGUES` is the only place that says
 * which table that is.
 */

import { asc, eq, ilike, or, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgSelect } from "drizzle-orm/pg-core";
import type { MasterKind } from "@universe/contracts";
import type {
  CatalogueEntry,
  CatalogueList,
  DatatableType,
  DefaultSort,
  OrderableColumns,
  PaginationResponse,
} from "@types";
import { DatatableToolkit } from "@utils";

import { db, schema, type NamedCatalogue } from "../../db/index";
import { literalPattern } from "../like";

/** The fields only some catalogues have, by the name the API gives them. */
type OwnField = Exclude<
  keyof CatalogueEntry,
  "id" | "name" | "active" | "createdAt"
>;

/** The fields a list row takes from the entries that own it. */
type OwnerName = Exclude<keyof CatalogueList, keyof CatalogueEntry>;

type Catalogue = {
  table: NamedCatalogue;
  /** The columns this catalogue has beyond the shared ones. */
  own: Partial<Record<OwnField, AnyPgColumn>>;
  /** The owners' names its list shows, read through `withOwners`. */
  ownerNames?: Partial<Record<OwnerName, AnyPgColumn>>;
};

/** Which table each catalogue is, and what it holds beyond a name. */
const CATALOGUES: Record<MasterKind, Catalogue> = {
  "jenis-unit": {
    table: schema.unitTypes,
    own: { unitKind: schema.unitTypes.kind },
  },
  "model-unit": { table: schema.unitModels, own: {} },
  "merk-unit": { table: schema.unitBrands, own: {} },
  "kelas-unit": {
    table: schema.unitClasses,
    own: { description: schema.unitClasses.description },
  },
  simper: {
    table: schema.simperTypes,
    own: { description: schema.simperTypes.description },
  },
  "kode-simper": {
    table: schema.simperCodes,
    own: { description: schema.simperCodes.description },
  },
  departemen: {
    table: schema.departments,
    own: {
      description: schema.departments.description,
      companyId: schema.departments.companyId,
    },
    ownerNames: { companyName: schema.companies.name },
  },
  mess: { table: schema.mess, own: {} },
  perusahaan: {
    table: schema.companies,
    own: {
      description: schema.companies.description,
      code: schema.companies.code,
    },
  },
  jabatan: {
    table: schema.positions,
    own: {
      description: schema.positions.description,
      fleetAllocation: schema.positions.fleetAllocation,
      departmentId: schema.positions.departmentId,
    },
    ownerNames: {
      departmentName: schema.departments.name,
      companyCode: schema.companies.code,
    },
  },
};

/**
 * A catalogue's sort keys, the same for all ten. `recent` is its own order:
 * the active entries first, then the latest change, then the latest creation.
 */
const orderableColumns = (table: NamedCatalogue) =>
  ({
    recent: [table.active, table.updatedAt, table.createdAt],
    name: table.name,
    createdAt: table.createdAt,
  }) satisfies OrderableColumns;

export const catalogueSortableFields = Object.keys(
  orderableColumns(schema.companies)
);

export const catalogueDefaultSort: DefaultSort = {
  sort: "recent",
  direction: "desc",
};

/** Equal rows never swap places between pages. */
const tieBreakers = (table: NamedCatalogue): SQL[] => [
  asc(table.name),
  asc(table.id),
];

/** A row as the driver answers it, its columns chosen by catalogue. */
type RowOf<T> = Omit<T, "createdAt"> & { createdAt: Date };

/** The columns of one entry: never `select *`, so a new one is opted in. */
function entryColumns({ table, own }: Catalogue): Record<string, AnyPgColumn> {
  return {
    id: table.id,
    name: table.name,
    active: table.active,
    createdAt: table.createdAt,
    ...own,
  };
}

/**
 * The joins `ownerNames` reads through: inner joins on not-null keys, so they
 * never drop an entry and a count needs none of them.
 */
function withOwners<T extends PgSelect>(kind: MasterKind, query: T) {
  const { companies, departments, positions } = schema;
  if (kind === "jabatan")
    return query
      .innerJoin(departments, eq(departments.id, positions.departmentId))
      .innerJoin(companies, eq(companies.id, departments.companyId));
  if (kind === "departemen")
    return query.innerJoin(companies, eq(companies.id, departments.companyId));
  return query;
}

/** A row with its timestamp as ISO. */
const toIso = <T extends { createdAt: Date }>(row: T) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

export const CatalogueRepository = () => {
  const dbInstance = db;

  /** A list read of one catalogue, its owners' names included. */
  function selectList(kind: MasterKind) {
    const catalogue = CATALOGUES[kind];
    return withOwners(
      kind,
      dbInstance
        .select({ ...entryColumns(catalogue), ...catalogue.ownerNames })
        .from(catalogue.table)
        .$dynamic()
    );
  }

  /** Which entries and in what order a list request means. */
  function listQuery(
    kind: MasterKind,
    queryParam: DatatableType
  ): { where: SQL | undefined; orderBy: SQL[] } {
    const { table, own } = CATALOGUES[kind];
    const orderBy = DatatableToolkit.parseSort(
      orderableColumns(table),
      queryParam,
      catalogueDefaultSort,
      tieBreakers(table)
    );
    const pattern: string | undefined = queryParam.search
      ? literalPattern(queryParam.search)
      : undefined;
    const where = pattern
      ? or(
          ilike(table.name, pattern),
          own.code ? ilike(own.code, pattern) : undefined
        )
      : undefined;
    return { where, orderBy };
  }

  /**
   * A page of a catalogue, the search and sort of `listQuery` on the page and
   * on its count alike.
   */
  async function findAll(
    kind: MasterKind,
    queryParam: DatatableType
  ): Promise<PaginationResponse<CatalogueList>> {
    const { table } = CATALOGUES[kind];
    const { where, orderBy } = listQuery(kind, queryParam);
    const { page, limit, offset } = DatatableToolkit.paging(queryParam);

    const [rows, totalCount] = await Promise.all([
      selectList(kind)
        .where(where)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
      dbInstance.$count(table, where),
    ]);
    return {
      data: (rows as RowOf<CatalogueList>[]).map(toIso),
      meta: { page, limit, totalCount },
    };
  }

  return { findAll };
};
