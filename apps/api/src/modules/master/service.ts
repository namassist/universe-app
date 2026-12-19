/**
 * The ten master catalogues' entries, behind one service: `kind` names the
 * catalogue on every method. The sheets live here too: what an export writes,
 * the blank template, and what a row of an imported file means (its target
 * for the `@utils` engine, which reads and validates a workbook against it).
 */

import ExcelJS from "exceljs";
import {
  MASTER_IMPORT_COLUMNS,
  MASTER_IMPORT_PARENT_COLUMNS,
  parseUnitKind,
  UNIT_KIND_LABELS,
  type MasterImportChange,
  type MasterImportPreview,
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
import {
  boolCell,
  boolText,
  HEADER_ROW,
  nearestName,
  readWorkbook,
  validateWorkbook,
  type Accepted,
  type ImportTarget,
  type ParseFailure,
} from "@utils";
import { db, isForeignKeyViolation, isUniqueViolation } from "../../db/index";

/* ------------------------------------------------------------------ sheets */

/** An entry as a sheet holds it and the import compares a row against. */
type SheetEntry = {
  id: string;
  name: string;
  description?: string;
  /** Companies only — the short form beside the name. */
  code?: string;
  /** Positions only — whether the allocation engine may draw from this one. */
  fleetAllocation?: boolean;
  /** Unit types only — the silhouette the phone draws them with. */
  kind?: UnitKind;
  /**
   * The owner's names, outermost first: `["PT UDU"]` for a department,
   * `["PT UDU", "HRM"]` for a position. Absent where the catalogue owns itself.
   */
  path?: string[];
  /** Positions only — the department it belongs to, for the scope check. */
  departmentId?: string;
  active: boolean;
};

/** A row of a file as the import would write it. */
type ParsedCatalogue = {
  name: string;
  description: string | undefined;
  code: string | undefined;
  fleetAllocation: boolean | undefined;
  kind: UnitKind | undefined;
  /** The resolved owner, where the kind has one. */
  parentId: string | undefined;
  /** `name`, or `owner|…|name` — what identifies this row in this file. */
  key: string;
  active: boolean;
};

/**
 * Names joined into one key, `company|department|name`, so a sheet row finds
 * its entry and its owner. A `|` or `\` inside a name is escaped first:
 * joined bare, `HR|OPS` / `Driver` and `HR` / `OPS|Driver` would be one key,
 * and a row of one department would update another's position. A lone name
 * is its own key, as the engine reads it when the catalogue has no owner:
 * every key of one catalogue has the same number of names, so it is still
 * unambiguous.
 */
function pathKey(names: readonly string[]): string {
  if (names.length === 1) return names[0]!;
  return names.map((n) => n.replace(/[\\|]/g, "\\$&")).join("|");
}

/**
 * What a kind needs beyond a name, for the three that need something.
 *
 * `byPath` is keyed on the joined lowercased owner names because that is what
 * the sheet can express — a spreadsheet names a company, not a uuid.
 */
type CatalogueShape = {
  /** Companies carry a code, and it is required. */
  hasCode?: boolean;
  /** Positions carry the fleet-allocation flag. */
  hasFleetFlag?: boolean;
  /** Unit types carry the equipment kind. */
  hasUnitKind?: boolean;
  parent?: {
    /** Import columns naming the owner, outermost first. */
    columns: readonly string[];
    /** `company` or `company|department` (`pathKey`), lowercased → the owner's id. */
    byPath: Map<string, string>;
    label: string;
  };
};

function catalogueTarget(
  kind: MasterKind,
  extra: "none" | "description",
  existing: Map<string, SheetEntry>,
  shape: CatalogueShape = {}
): ImportTarget<SheetEntry, ParsedCatalogue> {
  const columns = MASTER_IMPORT_COLUMNS[kind];
  const parent = shape.parent;

  /** The owner names this row states, joined the way `byPath` is keyed. */
  const pathOf = (read: (column: string) => string) =>
    (parent?.columns ?? []).map((c) => read(c));

  /* A company code is unique case-insensitively (`companies_code_lower_idx`),
     so a code another company holds, or one an earlier row of this file
     claimed, is a row error here rather than a refused write mid-import. */
  const codeHolders = new Map(
    [...existing.values()].flatMap((entry) =>
      entry.code ? [[entry.code.toLowerCase(), entry] as const] : []
    )
  );
  /** Lowercased code → the name of the row of this file that claimed it. */
  const codesInFile = new Map<string, string>();

  return {
    columns,
    required: ["nama"],
    existing,
    existingKeyOf: parent
      ? (read) => pathKey([...pathOf(read), read("nama")])
      : undefined,
    parse: (read, current) => {
      const name = read("nama");
      if (!name) return { issue: "Nama kosong", key: "", label: "" };

      const path = pathOf(read);
      let parentId: string | undefined;
      if (parent) {
        if (path.some((p) => !p))
          return {
            issue: `${parent.columns.join(" dan ")} wajib diisi — ${parent.label} menentukan baris ini milik siapa`,
            key: name,
            label: "",
          };
        parentId = parent.byPath.get(pathKey(path).toLowerCase());
        if (!parentId)
          return {
            issue: `${parent.label} "${path[path.length - 1]}" tidak ada di master${
              path.length > 1 ? ` di bawah "${path[0]}"` : ""
            } — tambahkan dulu, lalu import ulang`,
            key: name,
            label: path.join(" / "),
          };
      }

      const code = read("kode");
      if (shape.hasCode && !code && !current)
        return { issue: "Kode wajib diisi", key: name, label: "" };
      const rowCode = shape.hasCode ? code || (current?.code ?? "") : "";
      const holder = codeHolders.get(rowCode.toLowerCase());
      if (holder && holder.id !== current?.id)
        return {
          issue: `Kode "${rowCode}" sudah dipakai perusahaan "${holder.name}"`,
          key: name,
          label: "",
        };
      const claimant = codesInFile.get(rowCode.toLowerCase());
      if (claimant !== undefined)
        return {
          issue: `Kode "${rowCode}" ganda dalam file ini — sudah dipakai "${claimant}"`,
          key: name,
          label: "",
        };

      /* Blank keeps what the type has, and a new type with none is `other`.
         A value that is neither a slug nor a label is a row error: a quiet
         `other` would draw a dump truck as a blank box on every phone. */
      let kind: UnitKind | undefined;
      if (shape.hasUnitKind) {
        const text = read("jenis_alat");
        const parsedKind = text ? parseUnitKind(text) : null;
        if (text && !parsedKind)
          return {
            issue: `Jenis alat "${text}" tidak dikenal — pilih salah satu dari: ${Object.values(UNIT_KIND_LABELS).join(", ")}`,
            key: name,
            label: "",
          };
        kind = parsedKind ?? current?.kind ?? "other";
      }

      if (rowCode) codesInFile.set(rowCode.toLowerCase(), name);
      return {
        name,
        description:
          extra === "description"
            ? // Blank keeps what the record has, matching every other optional
              // column here and in the unit import. It used to overwrite, which
              // meant a file that simply left the column out silently wiped the
              // description off every row it touched.
              read("deskripsi") || (current?.description ?? "")
            : undefined,
        code: shape.hasCode ? rowCode : undefined,
        // Blank keeps what the record has, like every other optional column
        // here — a file that omits the column must not clear the flag off
        // every position it touches.
        fleetAllocation: shape.hasFleetFlag
          ? boolCell(read("alokasi_fleet"), current?.fleetAllocation ?? false)
          : undefined,
        kind,
        parentId,
        key: pathKey([...path, name]),
        active: boolCell(read("aktif"), current?.active ?? true),
      };
    },
    keyOf: (p) => p.key,
    labelOf: (p) => p.description ?? "",
    // The key *is* the master entry here, so a new one close to an existing one
    // is the near-duplicate worth catching.
    nearMatch: (key) =>
      nearestName(
        key,
        [...existing.values()].map((r) => r.name)
      ),
    diff: (current, parsed) => {
      const changes: MasterImportChange[] = [];
      // Compared case-sensitively even though the *match* is not: renaming
      // `hitachi` to `HITACHI` is a real change to what the screen shows.
      if (current.name !== parsed.name)
        changes.push({ field: "nama", from: current.name, to: parsed.name });
      if (
        parsed.description !== undefined &&
        (current.description ?? "") !== parsed.description
      )
        changes.push({
          field: "deskripsi",
          from: current.description ?? "",
          to: parsed.description,
        });
      if (parsed.code !== undefined && (current.code ?? "") !== parsed.code)
        changes.push({
          field: "kode",
          from: current.code ?? "",
          to: parsed.code,
        });
      if (
        parsed.fleetAllocation !== undefined &&
        (current.fleetAllocation ?? false) !== parsed.fleetAllocation
      )
        changes.push({
          field: "alokasi_fleet",
          from: boolText(current.fleetAllocation ?? false),
          to: boolText(parsed.fleetAllocation),
        });
      if (
        parsed.kind !== undefined &&
        (current.kind ?? "other") !== parsed.kind
      )
        changes.push({
          field: "jenis_alat",
          from: UNIT_KIND_LABELS[current.kind ?? "other"],
          to: UNIT_KIND_LABELS[parsed.kind],
        });
      if (current.active !== parsed.active)
        changes.push({
          field: "aktif",
          from: boolText(current.active),
          to: boolText(parsed.active),
        });
      return changes;
    },
  };
}

function catalogueSheet(
  kind: MasterKind
): [ExcelJS.Workbook, ExcelJS.Worksheet] {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(kind);
  ws.columns = MASTER_IMPORT_COLUMNS[kind].map((key) => ({
    header: key,
    key,
    width: key === "nama" || key === "deskripsi" ? 32 : 16,
  }));
  ws.getRow(HEADER_ROW).font = { bold: true };
  return [wb, ws];
}

async function catalogueWorkbook(
  kind: MasterKind,
  extra: "none" | "description",
  rows: SheetEntry[]
): Promise<Buffer> {
  const [wb, ws] = catalogueSheet(kind);
  const parentColumns = MASTER_IMPORT_PARENT_COLUMNS[kind] ?? [];
  for (const row of rows)
    ws.addRow({
      // The owner columns come from the row's own path, so an export of
      // `jabatan` is a file the import can take straight back.
      ...Object.fromEntries(
        parentColumns.map((column, i) => [column, row.path?.[i] ?? ""])
      ),
      nama: row.name,
      ...(extra === "description" ? { deskripsi: row.description ?? "" } : {}),
      ...(row.code !== undefined ? { kode: row.code } : {}),
      ...(row.fleetAllocation !== undefined
        ? { alokasi_fleet: boolText(row.fleetAllocation) }
        : {}),
      ...(row.kind !== undefined ? { jenis_alat: row.kind } : {}),
      aktif: boolText(row.active),
    });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * One filled-in row per kind, so the expected shape is obvious without a
 * manual — the same job the account template's example row does.
 *
 * A worked example rather than a description: `kelas-unit` shows a code beside
 * its description so the two are not transposed.
 */
const CATALOGUE_EXAMPLE: Record<MasterKind, Record<string, string>> = {
  "jenis-unit": { nama: "EXCAVATOR", jenis_alat: "excavator" },
  "model-unit": { nama: "EX2600-7BH" },
  "merk-unit": { nama: "HITACHI" },
  mess: { nama: "Mess A" },
  "kelas-unit": { nama: "BIGDIGGER", deskripsi: "Excavator besar (250T)" },
  simper: { nama: "F", deskripsi: "Full permit" },
  "kode-simper": {
    nama: "EXC 2600",
    deskripsi: "Excavator Hitachi EX2600 / EX2000",
  },
  perusahaan: {
    nama: "PT UNGGUL DINAMIKA UTAMA",
    kode: "UDU",
    deskripsi: "Kontraktor penambangan",
  },
  // The owner columns are filled in too, because a blank one in the example is
  // the reading "this is optional" — and it is the opposite of optional.
  departemen: {
    perusahaan: "PT UNGGUL DINAMIKA UTAMA",
    nama: "MINING OPERATION",
    deskripsi: "Operasi penambangan",
  },
  jabatan: {
    perusahaan: "PT UNGGUL DINAMIKA UTAMA",
    departemen: "MINING OPERATION",
    nama: "OPERATOR DUMP TRUCK",
    deskripsi: "Operator dump truck produksi",
    alokasi_fleet: "TRUE",
  },
};

/**
 * The blank template an operator downloads before filling it in.
 *
 * Separate from the export on purpose, even though the two share their columns:
 * an export of four hundred work areas is not something to type a new one into,
 * and a template is not something to check current data against. Reaching for
 * whichever template happened to be at hand is exactly how a spreadsheet of
 * account columns ends up at a catalogue's import.
 */
async function catalogueTemplate(kind: MasterKind): Promise<Buffer> {
  const [wb, ws] = catalogueSheet(kind);
  ws.addRow({ ...CATALOGUE_EXAMPLE[kind], aktif: boolText(true) });
  return Buffer.from(await wb.xlsx.writeBuffer());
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
async function refuseForeignPositions(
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

/** Whether a catalogue's sheet carries a description. */
const describedKind = (kind: MasterKind): "none" | "description" =>
  MASTER_IMPORT_COLUMNS[kind].includes("deskripsi") ? "description" : "none";

/**
 * An entry as a sheet holds it: its owners by name, outermost first, since a
 * sheet names a company where the table holds its id.
 */
function sheetRowOf(kind: MasterKind, row: CatalogueList): SheetEntry {
  const path =
    kind === "departemen"
      ? [row.companyName ?? ""]
      : kind === "jabatan"
        ? [row.companyName ?? "", row.departmentName ?? ""]
        : undefined;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    code: row.code,
    fleetAllocation: row.fleetAllocation,
    kind: row.unitKind,
    path,
    departmentId: row.departmentId,
    active: row.active,
  };
}

/** The owner's name as a sheet's error labels it. */
const OWNER_SHEET_LABELS: Partial<Record<MasterKind, string>> = {
  departemen: "Perusahaan",
  jabatan: "Departemen",
};

/**
 * What a catalogue's rows need beyond a name: the fields its columns carry,
 * and for an owned catalogue every owner a row may name, by path.
 */
async function sheetShape(kind: MasterKind): Promise<CatalogueShape> {
  const columns = MASTER_IMPORT_COLUMNS[kind];
  const ownerColumns = MASTER_IMPORT_PARENT_COLUMNS[kind];
  const owners = ownerColumns
    ? await CatalogueRepository().findOwners(kind)
    : [];
  return {
    hasCode: columns.includes("kode"),
    hasFleetFlag: columns.includes("alokasi_fleet"),
    hasUnitKind: columns.includes("jenis_alat"),
    ...(ownerColumns && {
      parent: {
        columns: ownerColumns,
        byPath: new Map(
          owners.map((owner) => [pathKey(owner.path).toLowerCase(), owner.id])
        ),
        label: OWNER_SHEET_LABELS[kind] ?? "",
      },
    }),
  };
}

/**
 * Every entry of the catalogue, keyed lowercase as the unique index compares
 * and qualified by the owner where that index is, so the two `MINING
 * OPERATION`s are two entries. Read by name, which is the order the
 * near-duplicate warning walks.
 */
async function sheetEntries(
  kind: MasterKind
): Promise<Map<string, SheetEntry>> {
  const rows = await CatalogueRepository().findAllUnpaged(kind, {
    filter: {},
    sort: "name",
    sortDirection: "asc",
  });
  return new Map(
    rows.map((row) => {
      const entry = sheetRowOf(kind, row);
      return [
        pathKey([...(entry.path ?? []), entry.name]).toLowerCase(),
        entry,
      ];
    })
  );
}

/** A file the import cannot read, refused on the file. */
function unreadableFile(failure: ParseFailure): BadRequestError {
  return new BadRequestError(failure.code, failure.message, [
    { field: "file", message: failure.message },
  ]);
}

/** An import refused for its rows, on the file: what the message says is wrong. */
function importHasErrors(message: string): UnprocessableEntityError {
  return new UnprocessableEntityError("import_has_errors", message, [
    { field: "file", message },
  ]);
}

/**
 * The refusal a row's write gets from a unique index another write beat it
 * to after the file was read: the same refusal as a wrong row in the preview,
 * naming the row, so a race is never a 500.
 */
function importRowTaken(
  error: unknown,
  row: number,
  parsed: ParsedCatalogue
): UnprocessableEntityError | undefined {
  if (!isUniqueViolation(error)) return undefined;
  const issue = isUniqueViolation(error, "companies_code_lower_idx")
    ? `kode "${parsed.code}" sudah dipakai perusahaan lain`
    : `"${parsed.name}" sudah ada di master ini`;
  return importHasErrors(
    `Baris ${row}: ${issue} — periksa lagi lalu import ulang`
  );
}

/**
 * The file read against the catalogue: what a commit would write, and the
 * preview of it. A file that cannot be read is a 400; a `dept` caller's file
 * naming a position of another department is refused whole, before anything
 * is written.
 */
async function readImport(
  kind: MasterKind,
  file: File,
  principal: SessionPrincipal
): Promise<{
  preview: MasterImportPreview;
  accepted: Accepted<SheetEntry, ParsedCatalogue>[];
}> {
  const workbook = await readWorkbook(await file.arrayBuffer());
  if ("code" in workbook) throw unreadableFile(workbook);
  const result = validateWorkbook(
    file.name,
    catalogueTarget(
      kind,
      describedKind(kind),
      await sheetEntries(kind),
      await sheetShape(kind)
    ),
    workbook
  );
  if ("code" in result) throw unreadableFile(result);
  // The department a row names and, for a row that updates, the department of
  // the entry it matched: the two agree, and the scope holds on both anyway.
  await refuseForeignPositions(
    kind,
    principal,
    result.accepted.flatMap(({ parsed, current }) =>
      current ? [parsed.parentId, current.departmentId] : [parsed.parentId]
    )
  );
  return result;
}

/** What a row writes; a field its catalogue does not have is left out. */
const valuesOf = (parsed: ParsedCatalogue) => ({
  name: parsed.name,
  active: parsed.active,
  ...(parsed.description !== undefined && { description: parsed.description }),
  ...(parsed.code !== undefined && { code: parsed.code }),
  ...(parsed.fleetAllocation !== undefined && {
    fleetAllocation: parsed.fleetAllocation,
  }),
  ...(parsed.kind !== undefined && { unitKind: parsed.kind }),
});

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

  /** What the list selects for this query, unpaged and in its order. */
  export: async (
    kind: MasterKind,
    queryParam: DatatableType
  ): Promise<Buffer> => {
    const rows = await CatalogueRepository().findAllUnpaged(kind, queryParam);
    return await catalogueWorkbook(
      kind,
      describedKind(kind),
      rows.map((row) => sheetRowOf(kind, row))
    );
  },

  template: async (kind: MasterKind): Promise<Buffer> => {
    return await catalogueTemplate(kind);
  },

  /** What an import of the file would do; writes nothing. */
  importPreview: async (
    kind: MasterKind,
    file: File,
    principal: SessionPrincipal
  ): Promise<MasterImportPreview> => {
    return (await readImport(kind, file, principal)).preview;
  },

  /**
   * Writes the whole file or nothing (design D10): a partly applied file of a
   * thousand rows is worse than a refused one, because the operator cannot
   * tell which half landed. Re-read rather than taken from a preview the
   * client hands back. A row that changes nothing is skipped, so an untouched
   * export re-imports with zero changes. The owner is written on a new entry
   * only: the parser matches on the pair, so a changed owner reads as a new
   * row, never as a move.
   */
  import: async (
    kind: MasterKind,
    file: File,
    principal: SessionPrincipal
  ): Promise<{ created: number; updated: number; mastersCreated: number }> => {
    const { preview, accepted } = await readImport(kind, file, principal);
    if (preview.errorCount > 0)
      throw importHasErrors(`${preview.errorCount} baris masih bermasalah`);

    const ownerField = catalogueOwners[kind]?.field;
    let created = 0;
    let updated = 0;
    await db.transaction(async (tx) => {
      for (const { row, current, changed, parsed } of accepted) {
        if (current && !changed) continue;
        try {
          if (current)
            await CatalogueRepository().update(
              kind,
              current.id,
              valuesOf(parsed),
              tx
            );
          else
            await CatalogueRepository().create(
              kind,
              {
                ...valuesOf(parsed),
                ...(ownerField && { [ownerField]: parsed.parentId }),
              },
              tx
            );
        } catch (error) {
          // Thrown out of the transaction, so every row this file wrote
          // before this one goes with it.
          throw importRowTaken(error, row, parsed) ?? error;
        }
        if (current) updated++;
        else created++;
      }
    });
    // A catalogue import references nothing, so it creates only its own rows.
    return { created, updated, mastersCreated: 0 };
  },
};
