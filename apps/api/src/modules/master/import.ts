/**
 * The spreadsheet template, export and import target of the master catalogues.
 *
 * Pure, and the part worth reading: it touches no database. `service.ts` hands
 * it the current rows; the engine that reads and validates a workbook against
 * the target is `@utils`.
 */

import ExcelJS from "exceljs";
import {
  MASTER_IMPORT_COLUMNS,
  MASTER_IMPORT_PARENT_COLUMNS,
  parseUnitKind,
  UNIT_KIND_LABELS,
  type MasterImportChange,
  type MasterKind,
  type UnitKind,
} from "@universe/contracts";

import {
  boolCell,
  boolText,
  HEADER_ROW,
  nearestName,
  type ImportTarget,
} from "@utils";

export type CatalogueExisting = {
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
  active: boolean;
};

export type ParsedCatalogue = {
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
 * What a kind needs beyond a name, for the three that need something.
 *
 * `byPath` is keyed on the joined lowercased owner names because that is what
 * the sheet can express — a spreadsheet names a company, not a uuid.
 */
export type CatalogueShape = {
  /** Companies carry a code, and it is required. */
  hasCode?: boolean;
  /** Positions carry the fleet-allocation flag. */
  hasFleetFlag?: boolean;
  /** Unit types carry the equipment kind. */
  hasUnitKind?: boolean;
  parent?: {
    /** Import columns naming the owner, outermost first. */
    columns: readonly string[];
    /** `company` or `company|department`, lowercased → the owner's id. */
    byPath: Map<string, string>;
    label: string;
  };
};

export function catalogueTarget(
  kind: MasterKind,
  extra: "none" | "description",
  existing: Map<string, CatalogueExisting>,
  shape: CatalogueShape = {}
): ImportTarget<CatalogueExisting, ParsedCatalogue> {
  const columns = MASTER_IMPORT_COLUMNS[kind];
  const parent = shape.parent;

  /** The owner names this row states, joined the way `byPath` is keyed. */
  const pathOf = (read: (column: string) => string) =>
    (parent?.columns ?? []).map((c) => read(c));

  return {
    columns,
    required: ["nama"],
    existing,
    existingKeyOf: parent
      ? (read) => [...pathOf(read), read("nama")].join("|")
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
        parentId = parent.byPath.get(path.join("|").toLowerCase());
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
        code: shape.hasCode ? code || (current?.code ?? "") : undefined,
        // Blank keeps what the record has, like every other optional column
        // here — a file that omits the column must not clear the flag off
        // every position it touches.
        fleetAllocation: shape.hasFleetFlag
          ? boolCell(read("alokasi_fleet"), current?.fleetAllocation ?? false)
          : undefined,
        kind,
        parentId,
        key: [...path, name].join("|"),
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

export async function catalogueWorkbook(
  kind: MasterKind,
  extra: "none" | "description",
  rows: CatalogueExisting[]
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
export async function catalogueTemplate(kind: MasterKind): Promise<Buffer> {
  const [wb, ws] = catalogueSheet(kind);
  ws.addRow({ ...CATALOGUE_EXAMPLE[kind], aktif: boolText(true) });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
