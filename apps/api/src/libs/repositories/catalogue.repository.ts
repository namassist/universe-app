/**
 * The ten master catalogues behind one repository: every method takes the
 * catalogue it reads or writes, and `CATALOGUES` is the only place that says
 * which table that is.
 */

import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { AnyPgColumn, PgSelect, PgTable } from "drizzle-orm/pg-core";
import {
  CATALOGUE_FILTER_SPEC,
  CATALOGUE_FILTER_SPECS,
  CATALOGUE_STATUSES,
  FLEET_FLAGS,
  isCatalogueStatus,
  isFleetFlag,
  isUnitKind,
  MASTER_KINDS,
  UNIT_KINDS,
  type CatalogueFilterField,
  type Filter,
  type MasterKind,
} from "@universe/contracts";
import type {
  CatalogueCreate,
  CatalogueDetail,
  CatalogueEntry,
  CatalogueList,
  CatalogueOption,
  CatalogueOwner,
  CatalogueReference,
  CatalogueUpdate,
  DatatableType,
  DefaultSort,
  FilterField,
  OrderableColumns,
  PaginationResponse,
} from "@types";
import { DatatableToolkit } from "@utils";

import {
  db,
  schema,
  type NamedCatalogue,
  type Transaction,
} from "../../db/index";
import { choiceWhere, flagWhere, textWhere } from "../filter-where";
import { literalPattern } from "../like";
import { isUuid } from "../uuid";

/** The fields only some catalogues have, by the name the API gives them. */
type OwnField = Exclude<
  keyof CatalogueEntry,
  "id" | "name" | "active" | "createdAt"
>;

/** The fields a list row takes from the entries that own it. */
type OwnerName = Exclude<keyof CatalogueList, keyof CatalogueEntry>;

/** A column that points at an entry, and whose rows it counts. */
type Referrer = {
  referrer: CatalogueReference["referrer"];
  table: PgTable;
  column: AnyPgColumn;
};

const byUnits = (column: AnyPgColumn): Referrer => ({
  referrer: "units",
  table: schema.units,
  column,
});

const byEmployees = (column: AnyPgColumn): Referrer => ({
  referrer: "employees",
  table: schema.employees,
  column,
});

type Catalogue = {
  table: NamedCatalogue;
  /** The columns this catalogue has beyond the shared ones. */
  own: Partial<Record<OwnField, AnyPgColumn>>;
  /** The owners' names its list shows, read through `withOwners`. */
  ownerNames?: Partial<Record<OwnerName, AnyPgColumn>>;
  /**
   * What points at an entry and blocks its delete, in the order a refusal
   * names them: every `restrict` foreign key into the table is listed here.
   */
  referrers: Referrer[];
};

/** Which table each catalogue is, and what it holds beyond a name. */
const CATALOGUES: Record<MasterKind, Catalogue> = {
  "jenis-unit": {
    table: schema.unitTypes,
    own: { unitKind: schema.unitTypes.kind },
    referrers: [
      byUnits(schema.units.typeId),
      {
        referrer: "operatorPoints",
        table: schema.operatorPoints,
        column: schema.operatorPoints.unitTypeId,
      },
    ],
  },
  "model-unit": {
    table: schema.unitModels,
    own: {},
    referrers: [byUnits(schema.units.modelId)],
  },
  "merk-unit": {
    table: schema.unitBrands,
    own: {},
    referrers: [byUnits(schema.units.brandId)],
  },
  "kelas-unit": {
    table: schema.unitClasses,
    own: { description: schema.unitClasses.description },
    referrers: [byUnits(schema.units.classId)],
  },
  simper: {
    table: schema.simperTypes,
    own: { description: schema.simperTypes.description },
    referrers: [byEmployees(schema.employees.simperTypeId)],
  },
  "kode-simper": {
    table: schema.simperCodes,
    own: { description: schema.simperCodes.description },
    referrers: [
      byUnits(schema.units.simperCodeId),
      // One row per code a person holds, so its rows count people.
      {
        referrer: "employees",
        table: schema.employeeSkills,
        column: schema.employeeSkills.simperCodeId,
      },
    ],
  },
  departemen: {
    table: schema.departments,
    own: {
      description: schema.departments.description,
      companyId: schema.departments.companyId,
    },
    ownerNames: { companyName: schema.companies.name },
    referrers: [
      byUnits(schema.units.departmentId),
      byEmployees(schema.employees.departmentId),
      {
        referrer: "positions",
        table: schema.positions,
        column: schema.positions.departmentId,
      },
      {
        referrer: "rosterDocuments",
        table: schema.rosterDocuments,
        column: schema.rosterDocuments.departmentId,
      },
    ],
  },
  mess: {
    table: schema.mess,
    own: {},
    referrers: [byEmployees(schema.employees.messId)],
  },
  perusahaan: {
    table: schema.companies,
    own: {
      description: schema.companies.description,
      code: schema.companies.code,
    },
    referrers: [
      byEmployees(schema.employees.companyId),
      {
        referrer: "departments",
        table: schema.departments,
        column: schema.departments.companyId,
      },
    ],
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
    referrers: [byEmployees(schema.employees.positionId)],
  },
};

/**
 * The two catalogues whose entries belong to an entry of another one: which
 * one, and the field that names the owner. Under its owner is also how far an
 * entry's name is unique.
 */
export const catalogueOwners: Partial<
  Record<MasterKind, { kind: MasterKind; field: "companyId" | "departmentId" }>
> = {
  departemen: { kind: "perusahaan", field: "companyId" },
  jabatan: { kind: "departemen", field: "departmentId" },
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

/** What the API checks of a filter's values beyond the grammar. */
const filterChecks = {
  company: { kind: "id" },
  department: { kind: "id" },
  unitKind: { enum: UNIT_KINDS },
  fleet: { enum: FLEET_FLAGS },
  status: { enum: CATALOGUE_STATUSES },
} as const;

/** Every filter any catalogue has: what the one list route documents. */
export const catalogueFilterableFields: FilterField[] =
  DatatableToolkit.fieldsOf(CATALOGUE_FILTER_SPEC, filterChecks);

/** The filters each catalogue takes; any other key is refused on it. */
export const catalogueFilterableFieldsByKind = Object.fromEntries(
  MASTER_KINDS.map((kind) => [
    kind,
    DatatableToolkit.fieldsOf(CATALOGUE_FILTER_SPECS[kind], filterChecks),
  ])
) as Record<MasterKind, FilterField[]>;

export const catalogueFilterExample: Record<CatalogueFilterField, string> = {
  company: "in.<company id>,<company id>",
  department: "notin.<department id>",
  unitKind: "in.excavator,dozer",
  description: "contains.produksi",
  fleet: "in.yes",
  status: "in.active",
};

/** Which catalogues take each filter, for the one list route's `/docs`. */
export const catalogueFilterNote: Record<string, string> = Object.fromEntries(
  catalogueFilterableFields.map(({ field }) => {
    const kinds = MASTER_KINDS.filter((kind) =>
      catalogueFilterableFieldsByKind[kind].some((own) => own.field === field)
    );
    return [
      field,
      kinds.length === MASTER_KINDS.length
        ? "On every catalogue."
        : `Only on ${kinds.join(", ")}.`,
    ];
  })
);

/** A list request without its page: what an export reads. */
type Unpaged = Omit<DatatableType, "page" | "perPage">;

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

/** A position's company is its department's: in or out of those listed. */
function companyOfDepartment(
  departmentId: AnyPgColumn,
  filter: Filter | undefined
): SQL | undefined {
  const { departments } = schema;
  const listed = choiceWhere(departments.companyId, filter, isUuid);
  if (!listed) return undefined;
  return inArray(
    departmentId,
    db.select({ id: departments.id }).from(departments).where(listed)
  );
}

/** One value to write: the table's key for it, its column and the value. */
type Write = { key: string; column: AnyPgColumn; value: unknown };

/**
 * What `data` writes to a catalogue: the given fields it has a column for. Only
 * the unit kind's key differs from the name the API gives it.
 */
function writesOf(
  { table, own }: Catalogue,
  data: CatalogueCreate | CatalogueUpdate
): Write[] {
  const columns: Partial<Record<string, AnyPgColumn>> = {
    name: table.name,
    active: table.active,
    ...own,
  };
  return Object.entries(data).flatMap(([field, value]) => {
    const column = columns[field];
    if (!column || value === undefined) return [];
    return [{ key: field === "unitKind" ? "kind" : field, column, value }];
  });
}

/** The writes as a row's values, keyed by its column names. */
const rowValuesOf = (writes: Write[]): Record<string, unknown> =>
  Object.fromEntries(writes.map(({ key, value }) => [key, value]));

/** A row with its timestamp as ISO. */
const toIso = <T extends { createdAt: Date }>(row: T) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

export const CatalogueRepository = () => {
  const dbInstance = db;

  /** A list read of one catalogue: its owners' names, and `extra` columns. */
  function selectList(
    kind: MasterKind,
    extra: Partial<Record<OwnerName, AnyPgColumn>> = {},
    tx?: Transaction
  ) {
    const database = tx || dbInstance;
    const catalogue = CATALOGUES[kind];
    return withOwners(
      kind,
      database
        .select({
          ...entryColumns(catalogue),
          ...catalogue.ownerNames,
          ...extra,
        })
        .from(catalogue.table)
        .$dynamic()
    );
  }

  /**
   * Which entries and in what order a list request means: the search over the
   * name (and a company's code), the catalogue's own filters, and the sort. A
   * filter the catalogue does not have, an unreadable value or an unknown sort
   * is a `BadRequestError`.
   */
  function listQuery(
    kind: MasterKind,
    queryParam: Unpaged
  ): { where: SQL | undefined; orderBy: SQL[] } {
    const { table, own } = CATALOGUES[kind];
    // Only the catalogue's own fields are read, so a filter below that reaches
    // its column is one the catalogue declares.
    const filters = DatatableToolkit.readFilters(
      queryParam.filter,
      catalogueFilterableFieldsByKind[kind]
    );
    const orderBy = DatatableToolkit.parseSort(
      orderableColumns(table),
      queryParam,
      catalogueDefaultSort,
      tieBreakers(table)
    );
    const pattern: string | undefined = queryParam.search
      ? literalPattern(queryParam.search)
      : undefined;
    const where = and(
      flagWhere(
        table.active,
        filters.status,
        isCatalogueStatus,
        (status) => status === "active"
      ),
      own.description && textWhere(own.description, filters.description),
      own.companyId && choiceWhere(own.companyId, filters.company, isUuid),
      own.departmentId &&
        companyOfDepartment(own.departmentId, filters.company),
      own.departmentId &&
        choiceWhere(own.departmentId, filters.department, isUuid),
      own.fleetAllocation &&
        flagWhere(
          own.fleetAllocation,
          filters.fleet,
          isFleetFlag,
          (flag) => flag === "yes"
        ),
      own.unitKind && choiceWhere(own.unitKind, filters.unitKind, isUnitKind),
      pattern
        ? or(ilike(table.name, pattern), own.code && ilike(own.code, pattern))
        : undefined
    );
    return { where, orderBy };
  }

  /**
   * A page of a catalogue, the search, filters and sort of `listQuery` on the
   * page and on its count alike.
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

  /**
   * Every row the list request selects, in its order, with no paging: what the
   * export writes and the import compares a file against. A sheet names an
   * entry's owners in full, so a position carries its company's name too.
   */
  async function findAllUnpaged(
    kind: MasterKind,
    queryParam: Unpaged
  ): Promise<CatalogueList[]> {
    const { where, orderBy } = listQuery(kind, queryParam);
    const rows = await selectList(
      kind,
      kind === "jabatan" ? { companyName: schema.companies.name } : {}
    )
      .where(where)
      .orderBy(...orderBy);
    return (rows as RowOf<CatalogueList>[]).map(toIso);
  }

  /**
   * The active entries, slim and unbounded, by name: the selection list. A
   * SIMPER entry's description is part of its label, so that one carries it.
   */
  async function findOptions(kind: MasterKind): Promise<CatalogueOption[]> {
    const { table, own } = CATALOGUES[kind];
    const rows = await dbInstance
      .select({
        id: table.id,
        name: table.name,
        ...(own.companyId && { companyId: own.companyId }),
        ...(own.departmentId && { departmentId: own.departmentId }),
        ...(kind === "simper" && { description: own.description }),
      })
      .from(table)
      .where(eq(table.active, true))
      .orderBy(...tieBreakers(table));
    return rows as CatalogueOption[];
  }

  /** One entry as the list shows it; `null` when there is none. */
  async function getDetail(
    kind: MasterKind,
    id: string,
    tx?: Transaction
  ): Promise<CatalogueDetail | null> {
    const rows = await selectList(kind, {}, tx)
      .where(eq(CATALOGUES[kind].table.id, id))
      .limit(1);
    const [row] = rows as RowOf<CatalogueDetail>[];
    return row ? toIso(row) : null;
  }

  /** The one entry `where` finds, leaving out `excludeId`; `null` when none. */
  async function findEntry(
    kind: MasterKind,
    where: SQL | undefined,
    excludeId?: string,
    tx?: Transaction
  ): Promise<CatalogueEntry | null> {
    const database = tx || dbInstance;
    const catalogue = CATALOGUES[kind];
    const { table } = catalogue;
    const rows = await database
      .select(entryColumns(catalogue))
      .from(table)
      .where(and(where, excludeId ? ne(table.id, excludeId) : undefined))
      .limit(1);
    const [row] = rows as RowOf<CatalogueEntry>[];
    return row ? toIso(row) : null;
  }

  /** The entry with its own fields; `null` when there is none. */
  async function findById(
    kind: MasterKind,
    id: string,
    tx?: Transaction
  ): Promise<CatalogueEntry | null> {
    return await findEntry(
      kind,
      eq(CATALOGUES[kind].table.id, id),
      undefined,
      tx
    );
  }

  /**
   * The entry holding a name, compared as its unique index does: ignoring
   * case, and under `ownerId` where the catalogue is owned (`null` where it is
   * not). Leaves out `excludeId`, the entry being saved; `null` when none does.
   */
  async function findByName(
    kind: MasterKind,
    name: string,
    ownerId: string | null,
    excludeId?: string,
    tx?: Transaction
  ): Promise<CatalogueEntry | null> {
    const { table, own } = CATALOGUES[kind];
    const owner = catalogueOwners[kind];
    const ownerColumn = owner && own[owner.field];
    // No entry of an owned catalogue is without an owner, so `null` finds none.
    const underOwner =
      ownerColumn && (ownerId ? eq(ownerColumn, ownerId) : sql`false`);
    return await findEntry(
      kind,
      and(sql`lower(${table.name}) = lower(${name})`, underOwner),
      excludeId,
      tx
    );
  }

  /**
   * The company holding a code, ignoring case as its unique index does, leaving
   * out `excludeId`, the company being saved; `null` when none does.
   */
  async function findByCompanyCode(
    code: string,
    excludeId?: string,
    tx?: Transaction
  ): Promise<CatalogueEntry | null> {
    return await findEntry(
      "perusahaan",
      sql`lower(${schema.companies.code}) = lower(${code})`,
      excludeId,
      tx
    );
  }

  /**
   * The entry that would own one of this catalogue, by its id; `null` when
   * there is none, or when nothing owns this catalogue.
   */
  async function findOwner(
    kind: MasterKind,
    ownerId: string,
    tx?: Transaction
  ): Promise<CatalogueEntry | null> {
    const owner = catalogueOwners[kind];
    return owner ? await findById(owner.kind, ownerId, tx) : null;
  }

  /**
   * Every entry that can own one of this catalogue, by path: a sheet names an
   * owner, and the insert needs its id. Empty where nothing owns it.
   */
  async function findOwners(kind: MasterKind): Promise<CatalogueOwner[]> {
    const { companies, departments } = schema;
    if (kind === "departemen") {
      const rows = await dbInstance
        .select({ id: companies.id, name: companies.name })
        .from(companies)
        .orderBy(asc(companies.name));
      return rows.map((row) => ({ id: row.id, path: [row.name] }));
    }
    if (kind === "jabatan") {
      const rows = await dbInstance
        .select({
          id: departments.id,
          name: departments.name,
          company: companies.name,
        })
        .from(departments)
        .innerJoin(companies, eq(companies.id, departments.companyId))
        .orderBy(asc(companies.name), asc(departments.name));
      return rows.map((row) => ({ id: row.id, path: [row.company, row.name] }));
    }
    return [];
  }

  /** The departments these positions belong to, each once; absent ids add none. */
  async function departmentsOfPositions(ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const { positions } = schema;
    const rows = await dbInstance
      .selectDistinct({ departmentId: positions.departmentId })
      .from(positions)
      .where(inArray(positions.id, ids));
    return rows.map((row) => row.departmentId);
  }

  /** How many rows of each referrer point at the entry, zeros included. */
  async function referenceCounts(
    kind: MasterKind,
    id: string
  ): Promise<CatalogueReference[]> {
    return await Promise.all(
      CATALOGUES[kind].referrers.map(async ({ referrer, table, column }) => ({
        referrer,
        count: await dbInstance.$count(table, eq(column, id)),
      }))
    );
  }

  /** Writes a new entry. A name or code taken violates its unique index. */
  async function create(
    kind: MasterKind,
    data: CatalogueCreate,
    tx?: Transaction
  ): Promise<void> {
    const database = tx || dbInstance;
    const catalogue = CATALOGUES[kind];
    await database
      .insert(catalogue.table)
      .values(rowValuesOf(writesOf(catalogue, data)));
  }

  /**
   * Writes an edit, and stamps the entry, only when a value really changes:
   * the stamp moves it to the top of the list. The owner is never written,
   * since moving a department would move everyone in it.
   */
  async function update(
    kind: MasterKind,
    id: string,
    changes: CatalogueUpdate,
    tx?: Transaction
  ): Promise<void> {
    const database = tx || dbInstance;
    const catalogue = CATALOGUES[kind];
    const { table } = catalogue;
    const ownerField = catalogueOwners[kind]?.field;
    const writes = writesOf(catalogue, changes).filter(
      ({ key }) => key !== ownerField
    );
    if (!writes.length) return;
    const differs = writes.map(
      ({ column, value }) => sql`${column} is distinct from ${value}`
    );
    await database
      .update(table)
      .set({ ...rowValuesOf(writes), updatedAt: sql`now()` })
      .where(and(eq(table.id, id), or(...differs)));
  }

  /**
   * Deletes the entry; one already gone is no error. An entry still in use is
   * refused by the foreign key, and the violation propagates.
   */
  async function remove(
    kind: MasterKind,
    id: string,
    tx?: Transaction
  ): Promise<void> {
    const database = tx || dbInstance;
    const { table } = CATALOGUES[kind];
    await database.delete(table).where(eq(table.id, id));
  }

  return {
    create,
    delete: remove,
    departmentsOfPositions,
    findAll,
    findAllUnpaged,
    findByCompanyCode,
    findById,
    findByName,
    findOptions,
    findOwner,
    findOwners,
    getDetail,
    referenceCounts,
    update,
  };
};
