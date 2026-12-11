/**
 * What the master routes and the routes beside them share: the catalogue table
 * map (`KIND_TABLES`), the menu that owns each kind, the row projection and the
 * permission check. The route surface is `index.ts`; the spreadsheet engine is
 * `import.ts`.
 */

import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  not,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { t } from "elysia";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import {
  CATALOGUE_DEFAULT_PAGE_SIZE,
  CATALOGUE_FILTER_SPEC,
  CATALOGUE_FILTER_SPECS,
  isCatalogueStatus,
  isFleetFlag,
  isUnitKind,
  parseFilters,
  type Filter,
  MASTER_IMPORT_PARENT_COLUMNS,
  MASTER_KINDS,
  UNIT_KINDS,
  type AccessMode,
  type EffectivePermissions,
  type MasterKind,
  type MenuSlug,
  type SessionPrincipal,
  type UnitKind,
} from "@universe/contracts";
import { db, schema, type NamedCatalogue } from "../../db/index";
import {
  catalogueTarget,
  readWorkbook,
  validateWorkbook,
  type CatalogueExisting,
  type CatalogueShape,
} from "./import";
import { MasterRecordSchema } from "../../libs/schemas";
import { literalExact, literalPattern } from "../../libs/like";
import { departmentIdOfNik } from "../auth/service";
export const MENU_OF_KIND: Record<MasterKind, MenuSlug> = {
  "jenis-unit": "jenis-unit",
  "model-unit": "model-unit",
  "merk-unit": "merk-unit",
  "kelas-unit": "kelas-unit",
  simper: "simper",
  "kode-simper": "kode-simper",
  departemen: "departemen",
  mess: "mess",
  perusahaan: "perusahaan",
  jabatan: "jabatan",
};

/** Any master grant opens the surface; the handler narrows to the kind asked for. */
export const MASTER_MENUS: MenuSlug[] = MASTER_KINDS.map(
  (k) => MENU_OF_KIND[k]
);

/** One referrer's contribution, so a refusal can say what is holding the row. */
export type ReferenceCount = { label: string; count: number };

/**
 * What a catalogue hangs off, for the two that hang off something.
 *
 * Departments belong to a company and positions to a department, which makes
 * `(parent, name)` their identity rather than `name` — `MINING OPERATION` names
 * two departments and `ADMIN` names fourteen positions. Everything here follows
 * from that: the parent is required on create, validated against the parent
 * table, projected onto the wire so a screen can group by it, and **not**
 * editable afterwards. Moving a department between companies would move every
 * employee in it to a company nobody chose, which is a migration and not a
 * field edit.
 */
export type ParentConfig = {
  /** What the field is called on the wire. */
  field: "companyId" | "departmentId";
  column: AnyPgColumn;
  /** The catalogue it points at, so an unknown id can be refused by name. */
  table: NamedCatalogue;
  label: string;
};

export type KindConfig = {
  table: NamedCatalogue;
  /** Which optional column this catalogue carries, if any. */
  extra: "none" | "description";
  /** Companies carry a short code beside their name — `UDU`, `RBS`. */
  hasCode?: boolean;
  /** Positions carry whether the allocation engine may draw from them. */
  hasFleetFlag?: boolean;
  /** Unit types carry the silhouette the phone draws them with. */
  hasUnitKind?: boolean;
  /** Set where this catalogue is owned by another one. */
  parent?: ParentConfig;
  /**
   * What points at this record, counted per referrer.
   *
   * `null` where nothing references the catalogue at all. Nothing sets it
   * today — every remaining catalogue has at least one referrer since
   * `employees` landed — and it stays for the next one that does not.
   *
   * A list rather than a single number because the two answers differ: "still
   * used by 3 units and 12 employees" tells an operator where to look, and
   * "still used by 15" does not.
   */
  countReferences: ((id: string) => Promise<ReferenceCount[]>) | null;
};

/** How many rows of one table point at this catalogue record. */
export async function countRows(
  table: PgTable,
  column: AnyPgColumn,
  id: string
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(table)
    .where(eq(column, id));
  return row?.count ?? 0;
}

export type Referrer = { label: string; table: PgTable; column: AnyPgColumn };

export const byUnits = (column: AnyPgColumn): Referrer => ({
  label: "unit",
  table: schema.units,
  column,
});

export const byEmployees = (column: AnyPgColumn): Referrer => ({
  label: "karyawan",
  table: schema.employees,
  column,
});

export const referencedBy =
  (...referrers: Referrer[]) =>
  (id: string): Promise<ReferenceCount[]> =>
    Promise.all(
      referrers.map(async (r) => ({
        label: r.label,
        count: await countRows(r.table, r.column, id),
      }))
    );

/**
 * Not `t.UnionEnum`: an optional one injects its *first* value when the field
 * is absent (see `AGENTS.md`), which here would turn every unrelated edit of a
 * type into `rear-dump-truck`.
 */
export const UnitKindInput = t.Unsafe<UnitKind>(
  t.Union(UNIT_KINDS.map((kind) => t.Literal(kind)))
);

export const KIND_TABLES: Record<MasterKind, KindConfig> = {
  "jenis-unit": {
    table: schema.unitTypes,
    extra: "none",
    hasUnitKind: true,
    countReferences: referencedBy(byUnits(schema.units.typeId)),
  },
  "model-unit": {
    table: schema.unitModels,
    extra: "none",
    countReferences: referencedBy(byUnits(schema.units.modelId)),
  },
  "merk-unit": {
    table: schema.unitBrands,
    extra: "none",
    countReferences: referencedBy(byUnits(schema.units.brandId)),
  },
  "kelas-unit": {
    table: schema.unitClasses,
    extra: "description",
    countReferences: referencedBy(byUnits(schema.units.classId)),
  },
  simper: {
    table: schema.simperTypes,
    extra: "description",
    countReferences: referencedBy(byEmployees(schema.employees.simperTypeId)),
  },
  "kode-simper": {
    table: schema.simperCodes,
    extra: "description",
    // Employees reach a qualification code through the join table, not through
    // a column of their own — one row per code a person holds (design D4).
    countReferences: referencedBy(byUnits(schema.units.simperCodeId), {
      label: "karyawan",
      table: schema.employeeSkills,
      column: schema.employeeSkills.simperCodeId,
    }),
  },
  departemen: {
    table: schema.departments,
    extra: "description",
    parent: {
      field: "companyId",
      column: schema.departments.companyId,
      table: schema.companies,
      label: "Perusahaan",
    },
    countReferences: referencedBy(
      byUnits(schema.units.departmentId),
      byEmployees(schema.employees.departmentId),
      {
        label: "jabatan",
        table: schema.positions,
        column: schema.positions.departmentId,
      }
    ),
  },
  mess: {
    table: schema.mess,
    extra: "none",
    countReferences: referencedBy(byEmployees(schema.employees.messId)),
  },
  perusahaan: {
    table: schema.companies,
    extra: "description",
    hasCode: true,
    countReferences: referencedBy(byEmployees(schema.employees.companyId), {
      label: "departemen",
      table: schema.departments,
      column: schema.departments.companyId,
    }),
  },
  jabatan: {
    table: schema.positions,
    extra: "description",
    hasFleetFlag: true,
    parent: {
      field: "departmentId",
      column: schema.positions.departmentId,
      table: schema.departments,
      label: "Departemen",
    },
    countReferences: referencedBy(byEmployees(schema.employees.positionId)),
  },
};

/** Every referrer folded into one number — what the bulk-delete result carries. */
export const totalOf = (counts: ReferenceCount[]) =>
  counts.reduce((sum, c) => sum + c.count, 0);

/**
 * "3 unit dan 12 karyawan", or a bare fallback.
 *
 * The counts are read *after* the database refused the delete, so they can be a
 * moment stale — and if every one comes back zero the row was freed in between.
 * The refusal still stands, so the message says what it can rather than
 * claiming a number it no longer has.
 */
export function describeReferences(counts: ReferenceCount[]): string {
  const parts = counts
    .filter((c) => c.count > 0)
    .map((c) => `${c.count} ${c.label}`);
  return parts.length ? parts.join(" dan ") : "data lain";
}

/**
 * The columns a kind projects — never `select *`, so a column added to a
 * catalogue reaches the wire only once someone decides it should.
 *
 * The two casts are the price of one handler over nine tables: `NamedCatalogue`
 * describes only the four columns every catalogue shares, and `extra` is what
 * says whether this particular one also has a `description`. The map and the
 * table definitions are the pairing that keeps them honest.
 */
export function projection(config: KindConfig): Record<string, AnyPgColumn> {
  const table = config.table;
  const extras: Record<string, AnyPgColumn> =
    config.extra === "description"
      ? {
          description: (table as unknown as { description: AnyPgColumn })
            .description,
        }
      : {};
  return {
    id: table.id,
    name: table.name,
    active: table.active,
    createdAt: table.createdAt,
    ...extras,
    ...(config.hasCode
      ? { code: (table as unknown as { code: AnyPgColumn }).code }
      : {}),
    ...(config.hasFleetFlag
      ? {
          fleetAllocation: (
            table as unknown as { fleetAllocation: AnyPgColumn }
          ).fleetAllocation,
        }
      : {}),
    ...(config.hasUnitKind
      ? { kind: (table as unknown as { kind: AnyPgColumn }).kind }
      : {}),
    ...(config.parent ? { [config.parent.field]: config.parent.column } : {}),
  };
}

/**
 * Apply an edit, but only when it changes a row: a PATCH that sets the values
 * already stored must not bump `updated_at` (it drives the list order). Returns
 * the row as it stands, or undefined when there is none.
 */
export async function updateCatalogueRow(
  config: KindConfig,
  id: string,
  values: Record<string, unknown>
): Promise<CatalogueRow | undefined> {
  const table = config.table as unknown as Record<string, AnyPgColumn>;
  const differs = Object.entries(values).map(
    ([key, value]) => sql`${table[key]} is distinct from ${value}`
  );
  const [updated] = (
    differs.length
      ? await db
          .update(config.table)
          .set({ ...values, updatedAt: sql`now()` })
          .where(and(eq(config.table.id, id), or(...differs)))
          .returning(projection(config))
      : []
  ) as CatalogueRow[];
  if (updated) return updated;
  const [row] = (await db
    .select(projection(config))
    .from(config.table)
    .where(eq(config.table.id, id))) as CatalogueRow[];
  return row;
}

export type CatalogueRow = {
  id: string;
  name: string;
  active: boolean;
  createdAt: Date;
  description?: string;
  type?: string;
  code?: string;
  fleetAllocation?: boolean;
  kind?: UnitKind;
  companyId?: string;
  departmentId?: string;
  /** The parent's name, on the paged list only (Departemen). */
  companyName?: string;
  /** The parent's name and its company's code, on the paged list only (Jabatan). */
  departmentName?: string;
  companyCode?: string;
};

export type MasterRecord = (typeof MasterRecordSchema)["static"];

export function toRecord(row: CatalogueRow): MasterRecord {
  return {
    id: row.id,
    name: row.name,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    ...(row.description !== undefined ? { description: row.description } : {}),
    ...(row.type !== undefined ? { type: row.type } : {}),
    ...(row.code !== undefined ? { code: row.code } : {}),
    ...(row.fleetAllocation !== undefined
      ? { fleetAllocation: row.fleetAllocation }
      : {}),
    ...(row.kind !== undefined ? { unitKind: row.kind } : {}),
    ...(row.companyId !== undefined ? { companyId: row.companyId } : {}),
    ...(row.departmentId !== undefined
      ? { departmentId: row.departmentId }
      : {}),
    ...(row.companyName !== undefined ? { companyName: row.companyName } : {}),
    ...(row.departmentName !== undefined
      ? { departmentName: row.departmentName }
      : {}),
    ...(row.companyCode !== undefined ? { companyCode: row.companyCode } : {}),
  } as MasterRecord;
}

/** Whether the id a create names actually exists in the parent catalogue. */
export async function parentExists(
  parent: ParentConfig,
  id: string
): Promise<boolean> {
  const [row] = await db
    .select({ id: parent.table.id })
    .from(parent.table)
    .where(eq(parent.table.id, id))
    .limit(1);
  return Boolean(row);
}

/**
 * Department scope on the one catalogue that is a department's own: `jabatan`.
 *
 * Reads of every catalogue stay unscoped (names are not sensitive and the
 * employee form needs them), but a `dept`-scoped caller holding `manage` on
 * `jabatan` may only write positions of the department their NIK belongs to.
 * Returns the refusal to send, or `null` when every department named is the
 * caller's own (or the caller's scope is `all`, or the kind is not `jabatan`).
 * A 403 rather than a 404 or a silent swap: the caller is told the write is
 * not theirs to make.
 */
export async function positionScopeRefusal(
  kind: MasterKind,
  principal: SessionPrincipal,
  departmentIds: (string | null | undefined)[]
): Promise<{ code: string; message: string } | null> {
  if (kind !== "jabatan") return null;
  if (principal.kind !== "user")
    return { code: "forbidden", message: "Akses ditolak" };
  if (principal.scope === "all") return null;

  const own = principal.nik ? await departmentIdOfNik(principal.nik) : null;
  if (!own)
    return {
      code: "forbidden",
      message: "Departemen akun ini tidak bisa ditentukan dari NIK-nya",
    };
  if (departmentIds.every((id) => id === own)) return null;
  return {
    code: "forbidden",
    message: "Jabatan hanya bisa diubah untuk departemen sendiri",
  };
}

/** The department each of these positions belongs to (absent ids omitted). */
export async function positionDepartments(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ d: schema.positions.departmentId })
    .from(schema.positions)
    .where(inArray(schema.positions.id, ids));
  return rows.map((r) => r.d);
}

/** `manage` satisfies `view`; `view` never satisfies `manage`. */
export function holds(
  permissions: EffectivePermissions,
  kind: MasterKind,
  mode: AccessMode
): boolean {
  const held = permissions[MENU_OF_KIND[kind]];
  if (held === undefined) return false;
  return mode === "view" ? true : held === "manage";
}

/* --------------------------------------------------------- import / export */

/**
 * The owner names of every row of an owned catalogue, keyed by row id.
 *
 * Read separately rather than folded into `projection`, because the projection
 * is what the *wire* carries — a screen wants the company's id to group by, an
 * exported spreadsheet wants its name to be re-importable, and the two are not
 * the same value.
 */
export async function cataloguePaths(
  kind: MasterKind
): Promise<Map<string, string[]>> {
  if (kind === "departemen") {
    const rows = await db
      .select({ id: schema.departments.id, company: schema.companies.name })
      .from(schema.departments)
      .innerJoin(
        schema.companies,
        eq(schema.companies.id, schema.departments.companyId)
      );
    return new Map(rows.map((r) => [r.id, [r.company]]));
  }
  if (kind === "jabatan") {
    const rows = await db
      .select({
        id: schema.positions.id,
        department: schema.departments.name,
        company: schema.companies.name,
      })
      .from(schema.positions)
      .innerJoin(
        schema.departments,
        eq(schema.departments.id, schema.positions.departmentId)
      )
      .innerJoin(
        schema.companies,
        eq(schema.companies.id, schema.departments.companyId)
      );
    return new Map(rows.map((r) => [r.id, [r.company, r.department]]));
  }
  return new Map();
}

/**
 * Owner path (lowercased, joined) → owner id, for the kinds that have one.
 *
 * This is the direction the import needs: a sheet names a company, and the
 * insert needs its uuid.
 */
export async function catalogueParents(
  kind: MasterKind
): Promise<CatalogueShape> {
  if (kind === "perusahaan") return { hasCode: true };
  if (kind === "jenis-unit") return { hasUnitKind: true };
  if (kind === "departemen") {
    const rows = await db
      .select({ id: schema.companies.id, name: schema.companies.name })
      .from(schema.companies);
    return {
      parent: {
        columns: MASTER_IMPORT_PARENT_COLUMNS.departemen!,
        byPath: new Map(rows.map((r) => [r.name.toLowerCase(), r.id])),
        label: "Perusahaan",
      },
    };
  }
  if (kind === "jabatan") {
    const rows = await db
      .select({
        id: schema.departments.id,
        name: schema.departments.name,
        company: schema.companies.name,
      })
      .from(schema.departments)
      .innerJoin(
        schema.companies,
        eq(schema.companies.id, schema.departments.companyId)
      );
    return {
      hasFleetFlag: true,
      parent: {
        columns: MASTER_IMPORT_PARENT_COLUMNS.jabatan!,
        byPath: new Map(
          rows.map((r) => [`${r.company}|${r.name}`.toLowerCase(), r.id])
        ),
        label: "Departemen",
      },
    };
  }
  return {};
}

/** Every row of a catalogue, in the shape the import engine compares against. */
export async function catalogueRows(
  kind: MasterKind,
  config: KindConfig,
  /** Narrows the set; the import compares against all of it, the export may not. */
  where?: SQL
): Promise<CatalogueExisting[]> {
  const rows = (await db
    .select(projection(config))
    .from(config.table)
    .where(where)
    .orderBy(asc(config.table.name))) as CatalogueRow[];
  const paths = await cataloguePaths(kind);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    type: r.type,
    code: r.code,
    fleetAllocation: r.fleetAllocation,
    kind: r.kind,
    path: paths.get(r.id),
    active: r.active,
  }));
}

/**
 * Keyed lowercase, which is the comparison the unique index enforces — and
 * qualified by the owner where that index is, so the two `MINING OPERATION`s
 * are two entries rather than one that overwrites the other.
 */
export async function catalogueMap(
  kind: MasterKind,
  config: KindConfig
): Promise<Map<string, CatalogueExisting>> {
  const rows = await catalogueRows(kind, config);
  return new Map(
    rows.map((r) => [[...(r.path ?? []), r.name].join("|").toLowerCase(), r])
  );
}

export async function previewCatalogue(kind: MasterKind, file: File) {
  const workbook = await readWorkbook(await file.arrayBuffer());
  if ("code" in workbook) return workbook;
  const config = KIND_TABLES[kind];
  return validateWorkbook(
    file.name,
    catalogueTarget(
      kind,
      config.extra,
      await catalogueMap(kind, config),
      await catalogueParents(kind)
    ),
    workbook
  );
}

/* What the other modules take from this one: the spreadsheet engine and the
   header failures every import words the same way. */
export {
  employeeEmail,
  employeeTarget,
  employeeTemplate,
  employeeWorkbook,
  readWorkbook,
  type EmployeeExisting,
  type UnitDepartment,
  type UnitExisting,
  unitTarget,
  unitTemplate,
  unitWorkbook,
  validateWorkbook,
} from "./import";
export {
  MAX_IMPORT_BYTES,
  cellText,
  missingColumnsFailure,
  type ParseFailure,
  unknownColumnsFailure,
} from "./import-columns";

/**
 * The selection list of a catalogue: active entries, slim, unbounded.
 * Ordered by name, which is how a picker lists them.
 */
export async function catalogueOptions(kind: MasterKind) {
  const config = KIND_TABLES[kind];
  const parent = config.parent;
  const rows = (await db
    .select({
      id: config.table.id,
      name: config.table.name,
      ...(parent ? { [parent.field]: parent.column } : {}),
      ...(kind === "simper"
        ? { description: schema.simperTypes.description }
        : {}),
    })
    .from(config.table)
    .where(eq(config.table.active, true))
    .orderBy(asc(config.table.name))) as {
    id: string;
    name: string;
    companyId?: string;
    departmentId?: string;
    description?: string;
  }[];
  return rows;
}

/* ------------------------------------------------------------ paged list */

/** The Status filter as a where clause; a malformed one is dropped. */
function statusWhere(
  table: NamedCatalogue,
  filter: Filter | undefined
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  const listed = filter.values.filter(isCatalogueStatus);
  if (!listed.length) return undefined;
  const wanted = new Set(listed.map((status) => status === "active"));
  const keep = [true, false].filter((active) =>
    filter.operator === "in" ? wanted.has(active) : !wanted.has(active)
  );
  if (keep.length === 2) return undefined;
  return keep.length ? eq(table.active, keep[0]!) : sql`false`;
}

/** Ids are uuids; anything else cannot match and must not reach the cast. */
const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

/** A text filter as a where clause on `column`: case-insensitive, literal. */
function textWhere(column: AnyPgColumn, filter: Filter | undefined) {
  if (filter?.type !== "text") return undefined;
  switch (filter.operator) {
    case "contains":
      return ilike(column, literalPattern(filter.value));
    case "notcontains":
      return not(ilike(column, literalPattern(filter.value)));
    case "eq":
      return ilike(column, literalExact(filter.value));
  }
}

/**
 * A choice filter as any of / none of `column`. `allowed` drops values the
 * field cannot hold; a filter left with none is ignored, as a malformed one.
 */
function choiceWhere(
  column: AnyPgColumn | SQL,
  filter: Filter | undefined,
  allowed: (value: string) => boolean = () => true
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  const values = filter.values.filter(allowed);
  if (!values.length) return undefined;
  return filter.operator === "in"
    ? inArray(column as AnyPgColumn, values)
    : notInArray(column as AnyPgColumn, values);
}

/** Alokasi Fleet: yes / no over the flag, both listed meaning no narrowing. */
function fleetWhere(
  table: NamedCatalogue,
  filter: Filter | undefined
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  const listed = filter.values.filter(isFleetFlag);
  if (!listed.length) return undefined;
  const wanted = new Set(listed.map((flag) => flag === "yes"));
  const keep = [true, false].filter((flag) =>
    filter.operator === "in" ? wanted.has(flag) : !wanted.has(flag)
  );
  if (keep.length === 2) return undefined;
  const column = (table as unknown as { fleetAllocation: AnyPgColumn })
    .fleetAllocation;
  return keep.length ? eq(column, keep[0]!) : sql`false`;
}

/** What the filters of `GET /v1/master/:kind` read, by query parameter. */
export type CatalogueQuery = {
  q?: string;
  status?: string;
  description?: string;
  company?: string;
  department?: string;
  fleet?: string;
  unitKind?: string;
};

/**
 * What the screen's search and filters mean: the one where clause the list,
 * its count and the export share, so none of them can describe another set.
 * Perusahaan's search reaches its name and code; the others match their name,
 * which is the code for Kelas Unit, SIMPER and Kode SIMPER. Each field applies
 * only to the catalogue that declares it (`CATALOGUE_FILTER_SPECS`).
 */
export function catalogueWhere(
  kind: MasterKind,
  query: CatalogueQuery
): SQL | undefined {
  const config = KIND_TABLES[kind];
  const table = config.table;
  const needle = query.q?.trim();
  const pattern = needle ? literalPattern(needle) : "";
  const spec = CATALOGUE_FILTER_SPECS[kind];
  const read = (name: string) =>
    name in spec
      ? (query as Record<string, string | undefined>)[name]
      : undefined;
  const filters = parseFilters(CATALOGUE_FILTER_SPEC, read);
  const column = (name: string) =>
    (table as unknown as Record<string, AnyPgColumn>)[name]!;
  return and(
    statusWhere(table, filters.status),
    textWhere(column("description"), filters.description),
    // Departemen's company is its own column; Jabatan's is its department's.
    kind === "departemen"
      ? choiceWhere(column("companyId"), filters.company, isUuid)
      : kind === "jabatan"
        ? companyOfDepartment(column("departmentId"), filters.company)
        : undefined,
    kind === "jabatan"
      ? choiceWhere(column("departmentId"), filters.department, isUuid)
      : undefined,
    kind === "jabatan" ? fleetWhere(table, filters.fleet) : undefined,
    kind === "jenis-unit"
      ? choiceWhere(column("kind"), filters.unitKind, isUnitKind)
      : undefined,
    needle
      ? config.hasCode
        ? or(
            ilike(table.name, pattern),
            ilike((table as unknown as { code: AnyPgColumn }).code, pattern)
          )
        : ilike(table.name, pattern)
      : undefined
  );
}

/** A position's department is in (or out of) the listed companies. */
function companyOfDepartment(
  departmentId: AnyPgColumn,
  filter: Filter | undefined
): SQL | undefined {
  if (filter?.type !== "choice") return undefined;
  const values = filter.values.filter(isUuid);
  if (!values.length) return undefined;
  const inCompanies = db
    .select({ id: schema.departments.id })
    .from(schema.departments)
    .where(inArray(schema.departments.companyId, values));
  return filter.operator === "in"
    ? inArray(departmentId, inCompanies)
    : notInArray(departmentId, inCompanies);
}

/** A page of a catalogue, with the parents' names its table shows. */
export async function cataloguePage(
  kind: MasterKind,
  query: CatalogueQuery & { page?: number; pageSize?: number }
) {
  const config = KIND_TABLES[kind];
  const page = query.page ?? 1;
  const pageSize = query.pageSize ?? CATALOGUE_DEFAULT_PAGE_SIZE;
  const where = catalogueWhere(kind, query);
  const table = config.table;

  const columns = {
    ...projection(config),
    ...(kind === "departemen" ? { companyName: schema.companies.name } : {}),
    ...(kind === "jabatan"
      ? {
          departmentName: schema.departments.name,
          companyCode: schema.companies.code,
        }
      : {}),
  };
  const base = db.select(columns).from(table).$dynamic();
  const joined =
    kind === "departemen"
      ? base.innerJoin(
          schema.companies,
          eq(schema.companies.id, schema.departments.companyId)
        )
      : kind === "jabatan"
        ? base
            .innerJoin(
              schema.departments,
              eq(schema.departments.id, schema.positions.departmentId)
            )
            .innerJoin(
              schema.companies,
              eq(schema.companies.id, schema.departments.companyId)
            )
        : base;

  const [rows, [totals]] = await Promise.all([
    joined
      .where(where)
      // Inactive last, then the latest change, the latest creation, name and
      // id, so ties never reorder between reads and pages never overlap.
      .orderBy(
        desc(table.active),
        desc(table.updatedAt),
        desc(table.createdAt),
        asc(table.name),
        asc(table.id)
      )
      .limit(pageSize)
      .offset((page - 1) * pageSize) as unknown as Promise<CatalogueRow[]>,
    db.select({ total: count() }).from(table).where(where),
  ]);
  return {
    rows: rows.map(toRecord),
    total: totals?.total ?? 0,
    page,
    pageSize,
  };
}
