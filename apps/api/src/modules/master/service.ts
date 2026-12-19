/**
 * `CatalogueService`, at the end, is the module's service. The functions before
 * it serve the routes that have not moved to it, the export and import
 * (#303), whose sheets are `import.ts`.
 */

import {
  and,
  asc,
  eq,
  ilike,
  inArray,
  not,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  CATALOGUE_FILTER_SPEC,
  CATALOGUE_FILTER_SPECS,
  isCatalogueStatus,
  isFleetFlag,
  isUnitKind,
  parseFilters,
  type Filter,
  MASTER_IMPORT_PARENT_COLUMNS,
  type MasterKind,
  type SessionPrincipal,
  type UnitKind,
} from "@universe/contracts";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  UnprocessableEntityError,
} from "@errors";
import {
  CatalogueRepository,
  catalogueOwners,
  EmployeeRepository,
} from "@repositories";
import type {
  CatalogueDetail,
  CatalogueEntry,
  CatalogueList,
  CatalogueOption,
  CatalogueReference,
  DatatableType,
  PaginationResponse,
} from "@types";
import { readWorkbook, validateWorkbook } from "@utils";
import {
  db,
  isForeignKeyViolation,
  isUniqueViolation,
  schema,
  type NamedCatalogue,
} from "../../db/index";
import {
  catalogueTarget,
  type CatalogueExisting,
  type CatalogueShape,
} from "./import";
import { literalExact, literalPattern } from "../../libs/like";
import { isUuid } from "../../libs/uuid";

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
};

export const KIND_TABLES: Record<MasterKind, KindConfig> = {
  "jenis-unit": {
    table: schema.unitTypes,
    extra: "none",
    hasUnitKind: true,
  },
  "model-unit": {
    table: schema.unitModels,
    extra: "none",
  },
  "merk-unit": {
    table: schema.unitBrands,
    extra: "none",
  },
  "kelas-unit": {
    table: schema.unitClasses,
    extra: "description",
  },
  simper: {
    table: schema.simperTypes,
    extra: "description",
  },
  "kode-simper": {
    table: schema.simperCodes,
    extra: "description",
    // Employees reach a qualification code through the join table, not through
    // a column of their own — one row per code a person holds (design D4).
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
  },
  mess: {
    table: schema.mess,
    extra: "none",
  },
  perusahaan: {
    table: schema.companies,
    extra: "description",
    hasCode: true,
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
  },
};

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
};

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

/* ------------------------------------------------- what the export selects */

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

/** What narrows the export, by query parameter. */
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
 * What the export's search and filters mean. Perusahaan's search reaches its
 * name and code; the others match their name, which is the code for Kelas Unit,
 * SIMPER and Kode SIMPER. Each field applies only to the catalogue that declares
 * it (`CATALOGUE_FILTER_SPECS`).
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

function masterNotFound(): NotFoundError {
  return new NotFoundError("master_not_found", "Data tidak ditemukan");
}

function masterExists(name: string): UnprocessableEntityError {
  const message = `"${name}" sudah ada di master ini`;
  return new UnprocessableEntityError("master_exists", message, [
    { field: "name", message },
  ]);
}

function masterCodeExists(code: string): UnprocessableEntityError {
  const message = `Kode "${code}" sudah dipakai perusahaan lain`;
  return new UnprocessableEntityError("master_code_exists", message, [
    { field: "code", message },
  ]);
}

function masterCodeRequired(): BadRequestError {
  const message = "Kode wajib diisi";
  return new BadRequestError("master_code_required", message, [
    { field: "code", message },
  ]);
}

/** The owner's name as the form labels it. */
const OWNER_LABELS = { companyId: "Perusahaan", departmentId: "Departemen" };

function masterParentRequired(
  field: keyof typeof OWNER_LABELS
): BadRequestError {
  const message = `${OWNER_LABELS[field]} wajib dipilih`;
  return new BadRequestError("master_parent_required", message, [
    { field, message },
  ]);
}

function masterParentNotFound(
  field: keyof typeof OWNER_LABELS
): BadRequestError {
  const message = `${OWNER_LABELS[field]} yang dipilih tidak ada di master`;
  return new BadRequestError("master_parent_not_found", message, [
    { field, message },
  ]);
}

/** What holds an entry, in the words of the delete's refusal. */
const REFERRER_LABELS: Record<CatalogueReference["referrer"], string> = {
  units: "unit",
  employees: "karyawan",
  departments: "departemen",
  positions: "jabatan",
  rosterDocuments: "dokumen roster",
  operatorPoints: "catatan poin operator",
};

/**
 * "3 unit dan 12 karyawan". The counts are read after the foreign key refused,
 * so they can be a moment stale; when all are zero the refusal still stands
 * and says what it can.
 */
function describeHolders(counts: CatalogueReference[]): string {
  const parts = counts
    .filter((c) => c.count > 0)
    .map((c) => `${c.count} ${REFERRER_LABELS[c.referrer]}`);
  return parts.length ? parts.join(" dan ") : "data lain";
}

function masterInUse(counts: CatalogueReference[]): UnprocessableEntityError {
  const message = `Masih dipakai oleh ${describeHolders(counts)} — nonaktifkan saja bila sudah tidak terpakai`;
  return new UnprocessableEntityError("master_in_use", message, [
    { field: "id", message },
  ]);
}

/** Every row that holds the entry, folded into one number. */
const totalOf = (counts: CatalogueReference[]): number =>
  counts.reduce((sum, c) => sum + c.count, 0);

/**
 * Department scope on the one catalogue that is a department's own: a `dept`
 * caller writes positions of the department their NIK belongs to and no
 * other. Every write of `jabatan` asks it with the departments it would touch,
 * before anything is written, so one foreign department refuses the whole
 * write. Callers with scope `all`, and the other catalogues, pass. Reads are
 * not scoped: catalogue names are not sensitive.
 */
export async function refuseForeignPositions(
  kind: MasterKind,
  principal: SessionPrincipal,
  departmentIds: (string | null | undefined)[]
): Promise<void> {
  if (kind !== "jabatan") return;
  if (principal.kind === "user" && principal.scope === "all") return;

  const own =
    principal.kind === "user" && principal.nik
      ? await EmployeeRepository().departmentIdOfNik(principal.nik)
      : null;
  if (!own)
    throw new ForbiddenError(
      "own_department_unknown",
      "Departemen akun ini tidak bisa ditentukan dari NIK-nya"
    );
  if (departmentIds.some((id) => id !== own))
    throw new ForbiddenError(
      "position_other_department",
      "Jabatan hanya bisa diubah untuk departemen sendiri"
    );
}

/** The entry, or the 404; a position outside the caller's scope is a 403. */
async function writableEntry(
  kind: MasterKind,
  id: string,
  principal: SessionPrincipal
): Promise<CatalogueEntry> {
  const entry = await CatalogueRepository().findById(kind, id);
  if (!entry) throw masterNotFound();
  await refuseForeignPositions(kind, principal, [entry.departmentId]);
  return entry;
}

/**
 * The two refusals the unique indexes can give a write: the company code has
 * an index of its own, and every other unique index of a catalogue is its
 * name's, under the owner where there is one.
 */
function translateUniqueViolation(
  error: unknown,
  name: string | undefined,
  code: string | undefined
): void {
  if (
    code !== undefined &&
    isUniqueViolation(error, "companies_code_lower_idx")
  )
    throw masterCodeExists(code);
  if (name !== undefined && isUniqueViolation(error)) throw masterExists(name);
}

/** The ten catalogues' entries; `kind` names the catalogue. */
export const CatalogueService = {
  findAll: async (
    kind: MasterKind,
    queryParam: DatatableType
  ): Promise<PaginationResponse<CatalogueList>> => {
    return await CatalogueRepository().findAll(kind, queryParam);
  },

  findOne: async (kind: MasterKind, id: string): Promise<CatalogueDetail> => {
    const entry = await CatalogueRepository().getDetail(kind, id);
    if (!entry) throw masterNotFound();
    return entry;
  },

  create: async (
    kind: MasterKind,
    data: {
      name: string;
      description?: string;
      active?: boolean;
      code?: string;
      fleetAllocation?: boolean;
      unitKind?: UnitKind;
      companyId?: string;
      departmentId?: string;
    },
    principal: SessionPrincipal
  ): Promise<void> => {
    const name = data.name.trim();
    const code = kind === "perusahaan" ? data.code?.trim() : undefined;
    if (kind === "perusahaan" && !code) throw masterCodeRequired();

    // Refused here as well as by the foreign key, so the caller is told which
    // field to fix rather than that a write failed.
    const owner = catalogueOwners[kind];
    const ownerId = owner ? data[owner.field] : undefined;
    if (owner) {
      if (!ownerId) throw masterParentRequired(owner.field);
      if (!(await CatalogueRepository().findOwner(kind, ownerId)))
        throw masterParentNotFound(owner.field);
    }
    await refuseForeignPositions(kind, principal, [data.departmentId]);

    if (code && (await CatalogueRepository().findByCompanyCode(code)))
      throw masterCodeExists(code);
    if (await CatalogueRepository().findByName(kind, name, ownerId ?? null))
      throw masterExists(name);

    try {
      await CatalogueRepository().create(kind, {
        ...data,
        name,
        ...(code !== undefined && { code }),
        ...(data.description !== undefined && {
          description: data.description.trim(),
        }),
      });
    } catch (error) {
      // Two creates can both pass the lookups; the indexes refuse the second,
      // and the foreign key an owner deleted in between.
      translateUniqueViolation(error, name, code);
      if (owner && isForeignKeyViolation(error))
        throw masterParentNotFound(owner.field);
      throw error;
    }
  },

  update: async (
    kind: MasterKind,
    id: string,
    data: {
      name?: string;
      description?: string;
      active?: boolean;
      code?: string;
      fleetAllocation?: boolean;
      unitKind?: UnitKind;
    },
    principal: SessionPrincipal
  ): Promise<void> => {
    const entry = await writableEntry(kind, id, principal);

    const name = data.name?.trim();
    const code = kind === "perusahaan" ? data.code?.trim() : undefined;
    if (code !== undefined && code !== entry.code) {
      if (await CatalogueRepository().findByCompanyCode(code, id))
        throw masterCodeExists(code);
    }
    if (name !== undefined && name !== entry.name) {
      const owner = catalogueOwners[kind];
      const ownerId = owner ? (entry[owner.field] ?? null) : null;
      if (await CatalogueRepository().findByName(kind, name, ownerId, id))
        throw masterExists(name);
    }

    // The repository writes, and stamps the entry, only what really changes.
    try {
      await CatalogueRepository().update(kind, id, {
        ...data,
        ...(name !== undefined && { name }),
        ...(code !== undefined && { code }),
        ...(data.description !== undefined && {
          description: data.description.trim(),
        }),
      });
    } catch (error) {
      translateUniqueViolation(error, name, code);
      throw error;
    }
  },

  delete: async (
    kind: MasterKind,
    id: string,
    principal: SessionPrincipal
  ): Promise<void> => {
    await writableEntry(kind, id, principal);

    // The foreign key decides, so an entry taken into use mid-delete is
    // refused too; what holds it is counted only for the message.
    try {
      await CatalogueRepository().delete(kind, id);
    } catch (error) {
      if (isForeignKeyViolation(error))
        throw masterInUse(
          await CatalogueRepository().referenceCounts(kind, id)
        );
      throw error;
    }
  },

  /**
   * Deletes what it can and names what it could not: one entry in use does not
   * keep nine unused ones. One statement per id, because in Postgres a refused
   * delete aborts its transaction. An id already gone counts as deleted: the
   * end state asked for holds. A `dept` caller naming one position of another
   * department is refused whole, before anything is deleted.
   */
  bulkDelete: async (
    kind: MasterKind,
    ids: string[],
    principal: SessionPrincipal
  ): Promise<{
    deleted: number;
    blocked: { id: string; name: string; references: number }[];
  }> => {
    const distinct = [...new Set(ids)];
    if (kind === "jabatan")
      await refuseForeignPositions(
        kind,
        principal,
        await CatalogueRepository().departmentsOfPositions(distinct)
      );

    let deleted = 0;
    const blocked: { id: string; name: string; references: number }[] = [];
    for (const id of distinct) {
      const entry = await CatalogueRepository().findById(kind, id);
      try {
        if (entry) await CatalogueRepository().delete(kind, id);
        deleted++;
      } catch (error) {
        if (!entry || !isForeignKeyViolation(error)) throw error;
        const counts = await CatalogueRepository().referenceCounts(kind, id);
        blocked.push({ id, name: entry.name, references: totalOf(counts) });
      }
    }
    return { deleted, blocked };
  },

  options: async (kind: MasterKind): Promise<CatalogueOption[]> => {
    return await CatalogueRepository().findOptions(kind);
  },
};
