/**
 * The spreadsheet template, export and import target of the unit registry
 * (design D10).
 *
 * Pure, and the part worth reading: it touches no database. `units.ts` hands it
 * the current rows; the engine that reads and validates a workbook against the
 * target is `@utils`.
 */

import ExcelJS from "exceljs";
import {
  UNIT_IMPORT_COLUMNS,
  type MasterImportChange,
  type MasterKind,
} from "@universe/contracts";

import {
  boolCell,
  boolText,
  HEADER_ROW,
  nearestName,
  type ImportTarget,
  type PendingRef,
  type Resolution,
} from "@utils";

export type UnitExisting = {
  id: string;
  code: string;
  className: string;
  typeName: string;
  modelName: string;
  brandName: string;
  simperCodeName: string | null;
  /**
   * Carried beside the name because the name alone no longer identifies a
   * department: two companies may each hold a `MINING OPERATION`, and a row
   * that keeps its department must keep *this* one, not whichever same-named
   * one a lookup happens to find.
   */
  departmentId: string | null;
  departmentName: string | null;
  serial: string;
  engineBrand: string;
  description: string;
  ftw: boolean;
  active: boolean;
};

/**
 * A parsed unit row.
 *
 * Every catalogue id may be `null`, meaning "this name is not in the master
 * yet" — the reference is carried by name until the commit creates the record
 * and can supply an id. `pending` says which ones, so nothing has to re-derive
 * it by scanning for nulls.
 *
 * A `null` id with a `null` *name* is a different thing entirely: the column
 * was left blank and that is allowed. Only the two optional references can be
 * in that state — `simperCodeId` on a unit needing no qualification, and
 * `departmentId` on a unit no department owns.
 */
export type ParsedUnit = {
  code: string;
  classId: string | null;
  className: string;
  typeId: string | null;
  typeName: string;
  modelId: string | null;
  modelName: string;
  brandId: string | null;
  brandName: string;
  simperCodeId: string | null;
  simperCodeName: string | null;
  departmentId: string | null;
  departmentName: string | null;
  serial: string;
  engineBrand: string;
  description: string;
  ftw: boolean;
  active: boolean;
  pending: PendingRef[];
};

/** One department a bare name could mean, with the company that qualifies it. */
export type UnitDepartment = { id: string; name: string; company: string };

/**
 * name (lowercased) → { id, name }, for each catalogue a unit row can name.
 *
 * Departments are the exception: their name is unique only within a company,
 * and the unit sheet has no company column — so the map carries *every* record
 * a name could mean, and the parser refuses the ones it cannot settle.
 */
export type Catalogues = {
  classes: Map<string, { id: string; name: string }>;
  types: Map<string, { id: string; name: string }>;
  models: Map<string, { id: string; name: string }>;
  brands: Map<string, { id: string; name: string }>;
  simperCodes: Map<string, { id: string; name: string }>;
  departments: Map<string, UnitDepartment[]>;
};

/** Which catalogue each reference column draws on, for the warning and the offer. */
const UNIT_REFS = {
  kelas: { kind: "kelas-unit", label: "Kelas" },
  jenis: { kind: "jenis-unit", label: "Jenis" },
  model: { kind: "model-unit", label: "Model" },
  merk: { kind: "merk-unit", label: "Merk" },
  departemen: { kind: "departemen", label: "Departemen" },
  kode_simper: { kind: "kode-simper", label: "Kode SIMPER" },
} as const satisfies Record<string, { kind: MasterKind; label: string }>;

export type UnitRefColumn = keyof typeof UNIT_REFS;

export function unitTarget(
  existing: Map<string, UnitExisting>,
  catalogues: Catalogues,
  /**
   * Whether an unknown value in this column may be created rather than refused.
   *
   * A predicate rather than a flag because the answer is per catalogue: the
   * caller's `manage` grants are per master menu, and someone who may add a
   * unit model has not thereby been given departments.
   */
  mayCreate: (kind: MasterKind) => boolean
): ImportTarget<UnitExisting, ParsedUnit> {
  return {
    columns: UNIT_IMPORT_COLUMNS,
    required: ["kode"],
    existing,
    parse: (read, current) => {
      const code = read("kode").toUpperCase();
      if (!code) return { issue: "Kode unit kosong", key: "", label: "" };

      /**
       * Resolve one catalogue reference.
       *
       * Matched lowercased and trimmed (`cellText` already trimmed), which is
       * the same comparison the `lower(name)` index enforces — so a file whose
       * casing differs from the catalogue imports cleanly, and only a genuine
       * misspelling misses.
       *
       * A miss is not automatically a failure any more: if the caller may add
       * to that catalogue it comes back as `{ pending }`, carrying the name
       * until the commit creates the record and can supply an id.
       */
      const resolve = (
        column: UnitRefColumn,
        map: Map<string, { id: string; name: string }>,
        currentName: string | null | undefined
      ): Resolution => {
        const raw = read(column);
        if (!raw)
          return currentName ? map.get(currentName.toLowerCase()) : null;
        const found = map.get(raw.toLowerCase());
        if (found) return found;
        const ref = UNIT_REFS[column];
        if (!mayCreate(ref.kind)) return { missing: raw, label: ref.label };
        // Checked only once a value is known to be new, which is the only time
        // "did you mean" is a question worth asking.
        const similarTo = nearestName(
          raw,
          [...map.values()].map((r) => r.name)
        );
        return {
          pending: {
            kind: ref.kind,
            name: raw,
            label: ref.label,
            ...(similarTo ? { similarTo } : {}),
          },
        };
      };

      /**
       * The department, resolved apart from the leaf catalogues above.
       *
       * A department belongs to a company (design D1) and its name is unique
       * only within one (D2), while the unit sheet carries no company column —
       * so a bare name can be ambiguous, and an unknown one can never be
       * created from here: a department without a company is a row the
       * database refuses, and one filed under a guessed company is worse (D7).
       *
       * A cell that names the unit's own current department keeps it — by id,
       * not by lookup — so an untouched export re-imports cleanly even where
       * the name is ambiguous. Only a cell that would *move* the unit has to
       * settle which department it means.
       */
      const department = (): Resolution => {
        const raw = read("departemen");
        if (!raw)
          return current?.departmentId
            ? { id: current.departmentId, name: current.departmentName ?? "" }
            : null;
        if (
          current?.departmentId &&
          current.departmentName?.toLowerCase() === raw.toLowerCase()
        )
          return { id: current.departmentId, name: current.departmentName };
        const candidates = catalogues.departments.get(raw.toLowerCase()) ?? [];
        if (candidates.length === 1)
          return { id: candidates[0]!.id, name: candidates[0]!.name };
        if (candidates.length > 1)
          return {
            missing: raw,
            label: "Departemen",
            because:
              `Departemen "${raw}" ada di beberapa perusahaan (${candidates
                .map((c) => c.company)
                .join(", ")}) — nama saja tidak menentukan yang mana. ` +
              `Pindahkan unit ini lewat menu Database Unit, yang memilih departemennya langsung.`,
          };
        return {
          missing: raw,
          label: "Departemen",
          because:
            `Departemen "${raw}" tidak ada di master. Departemen milik sebuah perusahaan, ` +
            `jadi tidak pernah dibuat lewat import unit — tambahkan dulu di menu Departemen ` +
            `di bawah perusahaan yang benar, lalu import ulang.`,
        };
      };

      const resolved = {
        cls: resolve("kelas", catalogues.classes, current?.className),
        typ: resolve("jenis", catalogues.types, current?.typeName),
        mdl: resolve("model", catalogues.models, current?.modelName),
        brd: resolve("merk", catalogues.brands, current?.brandName),
        dpt: department(),
        spc: resolve(
          "kode_simper",
          catalogues.simperCodes,
          current?.simperCodeName
        ),
      };

      for (const value of Object.values(resolved)) {
        if (value && "missing" in value)
          return {
            issue:
              value.because ??
              `${value.label} "${value.missing}" tidak ada di master, dan Anda tidak punya akses menambahnya — minta ditambahkan di menu masternya`,
            key: code,
            label: value.missing,
          };
      }

      // The four required references: absent on a new row is a failed row, not
      // a null column, because the database would refuse it anyway. A pending
      // one counts as present — it will exist by the time anything is written.
      //
      // `departemen` is deliberately not among them. A unit no department owns
      // is a company-wide asset, and a blank column says so; requiring it would
      // force operators to invent an owner for the shared fleet.
      const required = [
        [resolved.cls, "Kelas"],
        [resolved.typ, "Jenis"],
        [resolved.mdl, "Model"],
        [resolved.brd, "Merk"],
      ] as const;
      for (const [value, label] of required) {
        if (!value)
          return { issue: `${label} wajib diisi`, key: code, label: "" };
      }

      /** `{ id, name }` once resolved, `{ id: null, name }` while pending. */
      type Ref = { id: string | null; name: string };
      const pending: PendingRef[] = [];
      const ref = (value: Resolution): Ref => {
        if (!value) return { id: null, name: "" };
        if ("pending" in value) {
          pending.push(value.pending);
          return { id: null, name: value.pending.name };
        }
        // `missing` was returned above, so only a resolved record is left.
        return value as { id: string; name: string };
      };

      const cls = ref(resolved.cls);
      const typ = ref(resolved.typ);
      const mdl = ref(resolved.mdl);
      const brd = ref(resolved.brd);
      // The two optional references: a blank column means none at all, which is
      // a null id *and* a null name — distinct from a pending one, whose name
      // is what the commit resolves it by.
      const spc = resolved.spc ? ref(resolved.spc) : null;
      const dpt = resolved.dpt ? ref(resolved.dpt) : null;

      return {
        code,
        classId: cls.id,
        className: cls.name,
        typeId: typ.id,
        typeName: typ.name,
        modelId: mdl.id,
        modelName: mdl.name,
        brandId: brd.id,
        brandName: brd.name,
        simperCodeId: spc?.id ?? null,
        simperCodeName: spc?.name ?? null,
        departmentId: dpt?.id ?? null,
        departmentName: dpt?.name ?? null,
        serial: read("serial") || (current?.serial ?? ""),
        engineBrand: read("engine_brand") || (current?.engineBrand ?? ""),
        description: read("deskripsi") || (current?.description ?? ""),
        ftw: boolCell(read("ftw"), current?.ftw ?? false),
        active: boolCell(read("aktif"), current?.active ?? true),
        pending,
      };
    },
    pendingOf: (p) => p.pending,
    keyOf: (p) => p.code,
    labelOf: (p) => `${p.modelName} · ${p.brandName}`,
    diff: (current, parsed) => {
      const changes: MasterImportChange[] = [];
      const compare = (
        field: string,
        from: string | null,
        to: string | null
      ) => {
        if ((from ?? "") !== (to ?? "")) changes.push({ field, from, to });
      };
      compare("kelas", current.className, parsed.className);
      compare("jenis", current.typeName, parsed.typeName);
      compare("model", current.modelName, parsed.modelName);
      compare("merk", current.brandName, parsed.brandName);
      compare("kode_simper", current.simperCodeName, parsed.simperCodeName);
      compare("departemen", current.departmentName, parsed.departmentName);
      compare("serial", current.serial, parsed.serial);
      compare("engine_brand", current.engineBrand, parsed.engineBrand);
      compare("deskripsi", current.description, parsed.description);
      compare("ftw", boolText(current.ftw), boolText(parsed.ftw));
      compare("aktif", boolText(current.active), boolText(parsed.active));
      return changes;
    },
  };
}

function unitSheet(): [ExcelJS.Workbook, ExcelJS.Worksheet] {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("unit");
  ws.columns = UNIT_IMPORT_COLUMNS.map((key) => ({
    header: key,
    key,
    width: key === "deskripsi" || key === "serial" ? 30 : 18,
  }));
  ws.getRow(HEADER_ROW).font = { bold: true };
  return [wb, ws];
}

/**
 * The unit template's example row names catalogue values that the seed
 * creates, so a first import against a seeded database succeeds as written
 * rather than failing on six references at once.
 */
export async function unitTemplate(): Promise<Buffer> {
  const [wb, ws] = unitSheet();
  ws.addRow({
    kode: "EX8001",
    kelas: "BIGDIGGER",
    jenis: "EXCAVATOR",
    model: "EX2600-7BH",
    merk: "HITACHI",
    kode_simper: "EXC 2600",
    departemen: "Mining Operation",
    serial: "KEA90E00007046",
    engine_brand: "CUMMINS",
    deskripsi: "EXCAVATOR250T",
    ftw: boolText(false),
    aktif: boolText(true),
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function unitWorkbook(rows: UnitExisting[]): Promise<Buffer> {
  const [wb, ws] = unitSheet();
  for (const row of rows)
    ws.addRow({
      kode: row.code,
      kelas: row.className,
      jenis: row.typeName,
      model: row.modelName,
      merk: row.brandName,
      // Both optional references export blank when absent, and a blank cell is
      // what the import reads back as "leave it alone" — so the round trip of
      // an unowned unit stays unowned rather than acquiring a department.
      kode_simper: row.simperCodeName ?? "",
      departemen: row.departmentName ?? "",
      serial: row.serial,
      engine_brand: row.engineBrand,
      deskripsi: row.description,
      ftw: boolText(row.ftw),
      aktif: boolText(row.active),
    });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
