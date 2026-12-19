/**
 * The spreadsheet template, export and import target of the employee register
 * (employee D11).
 *
 * Pure, and the part worth reading: it touches no database. `employees.ts`
 * hands it the current rows; the engine that reads and validates a workbook
 * against the target is `@utils`.
 *
 * The engine offers to create an unknown catalogue value. The employee import
 * follows that rule for five of its six references and breaks it for one.
 * `kode-simper` is never created from an employee sheet, at any grant level,
 * because the two mistakes are not comparable: a misspelled company is a label
 * somebody can tidy later, while a misspelled qualification code is a claim of
 * competence that matches no unit, produces no error, and shows up as a machine
 * standing idle at the start of a shift.
 */

import ExcelJS from "exceljs";
import {
  BLOOD_TYPES,
  EMPLOYEE_EMAIL_DOMAIN,
  EMPLOYEE_IMPORT_COLUMNS,
  EMPLOYEE_STATUSES,
  isEmployeeEmail,
  MCU_RESULTS,
  SKILL_SEPARATOR,
  type BloodType,
  type EmployeeStatus,
  type MasterImportChange,
  type MasterKind,
  type McuResult,
} from "@universe/contracts";

import {
  HEADER_ROW,
  nearestName,
  type ImportTarget,
  type PendingRef,
  type Resolution,
} from "@utils";

export type EmployeeExisting = {
  id: string;
  nik: string;
  name: string;
  companyName: string;
  positionName: string;
  departmentName: string;
  messName: string | null;
  simperTypeName: string | null;
  joinDate: string | null;
  status: EmployeeStatus;
  simperNo: string;
  simperExp: string | null;
  /** Qualification code names, sorted — the shape the sheet's cell holds. */
  skills: string[];
  license: string;
  mcu: McuResult | null;
  mcuExp: string | null;
  blood: BloodType | null;
  medical: string;
  block: string;
  room: string;
  phone: string;
  emergency: string;
  email: string | null;
};

/**
 * A parsed employee row.
 *
 * Same convention as `ParsedUnit` (`modules/fleet/units-import.ts`): a
 * catalogue id may be `null` while the reference is carried by name until the
 * commit creates the record and can supply one. `skillIds` is the exception —
 * it is never null, because a qualification code is never created by an
 * employee import (design D11), so a code that did not resolve failed the row
 * long before this shape was built.
 */
export type ParsedEmployee = {
  nik: string;
  name: string;
  companyId: string | null;
  companyName: string;
  positionId: string | null;
  positionName: string;
  departmentId: string | null;
  departmentName: string;
  messId: string | null;
  messName: string | null;
  simperTypeId: string | null;
  simperTypeName: string | null;
  joinDate: string | null;
  status: EmployeeStatus;
  simperNo: string;
  simperExp: string | null;
  skillIds: string[];
  skillNames: string[];
  license: string;
  mcu: McuResult | null;
  mcuExp: string | null;
  blood: BloodType | null;
  medical: string;
  block: string;
  room: string;
  phone: string;
  emergency: string;
  email: string | null;
  pending: PendingRef[];
};

/**
 * Lowercased key → { id, name }, for each catalogue an employee row names.
 *
 * Two of them are keyed on more than a name, because two of them are no longer
 * identified by one: a department by `company|department`, a position by
 * `company|department|position`.
 */
export type EmployeeCatalogues = {
  companies: Map<string, { id: string; name: string }>;
  positions: Map<string, { id: string; name: string }>;
  departments: Map<string, { id: string; name: string }>;
  messes: Map<string, { id: string; name: string }>;
  simperTypes: Map<string, { id: string; name: string }>;
  /** Read but never written: see `kode_simper` below. */
  simperCodes: Map<string, { id: string; name: string }>;
};

/**
 * The five columns that may offer a catalogue addition.
 *
 * `kode_simper` is deliberately absent, and that absence is the whole of D11 —
 * see the parse below.
 */
const EMPLOYEE_REFS = {
  perusahaan: { kind: "perusahaan", label: "Perusahaan" },
  jabatan: { kind: "jabatan", label: "Jabatan" },
  departemen: { kind: "departemen", label: "Departemen" },
  mess: { kind: "mess", label: "Mess" },
  simper: { kind: "simper", label: "Tipe SIMPER" },
} as const satisfies Record<string, { kind: MasterKind; label: string }>;

type EmployeeRefColumn = keyof typeof EMPLOYEE_REFS;

/** What the row's own text says about a qualification code that does not exist. */
const UNKNOWN_SKILL_ISSUE = (code: string) =>
  `Kode SIMPER "${code}" tidak ada di master. Kode kualifikasi tidak pernah ` +
  `dibuat lewat import karyawan — tambahkan dulu di menu Kode SIMPER, lalu ` +
  `import ulang. Kode yang salah ketik menghasilkan operator yang tampak ` +
  `punya keahlian tapi tidak pernah cocok dengan unit mana pun.`;

/** `YYYY-MM-DD`, or a reason it is not one. Blank keeps what the record has. */
function dateValue(
  raw: string,
  current: string | null | undefined
): { date: string | null } | { issue: string } {
  if (!raw) return { date: current ?? null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw))
    return { issue: `Tanggal "${raw}" harus berformat YYYY-MM-DD` };
  /*
   * The shape is not the date. "2027-01-32" matches the pattern above
   * perfectly, and only Postgres knows January has 31 days — so it used to
   * pass validation, reach the driver mid-sheet, and come back as a raw
   * `date/time field value out of range`, with no row and no column named.
   * That is precisely the failure this validator exists to prevent, and the
   * spreadsheets that produce it are common: a generator that counts days
   * upward without rolling the month emits a run of them.
   *
   * Round-tripping through `Date.UTC` is the check — it normalizes rather than
   * rejects, so a value that comes back different is a value that does not
   * exist. UTC, not local: a local-midnight construction shifts the day either
   * side of the date line and would reject or accept by the server's timezone.
   */
  const [year, month, day] = raw.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  )
    return { issue: `Tanggal "${raw}" tidak ada dalam kalender` };
  return { date: raw };
}

/** Case-insensitive lookup into a small closed vocabulary. */
const matchIn = <T extends string>(
  values: readonly T[],
  raw: string
): T | undefined => values.find((v) => v.toLowerCase() === raw.toLowerCase());

export function employeeTarget(
  existing: Map<string, EmployeeExisting>,
  catalogues: EmployeeCatalogues,
  /**
   * Whether an unknown value in this column may be created rather than refused.
   *
   * Per catalogue, because the caller's `manage` grants are per master menu:
   * someone who may add a position has not thereby been given departments.
   * Never consulted for `kode-simper`, which is refused regardless.
   */
  mayCreate: (kind: MasterKind) => boolean,
  /**
   * The one department a scoped caller may write into, if their scope names
   * one.
   *
   * Checked on both sides of the row: the department the sheet states, and the
   * one the employee is already in. Only the first would let a department admin
   * pull somebody out of a neighbouring department by writing their NIK into
   * their own sheet — a transfer nobody in the other department agreed to, and
   * one that reads as an ordinary import.
   *
   * `existing` is deliberately still unscoped, for the reason its caller
   * documents: a NIK the caller cannot see has to *resolve* in order to be
   * refused, or the row would be treated as a new employee and collide with
   * the unique index halfway through the commit.
   */
  restrictTo?: { id: string; name: string }
): ImportTarget<EmployeeExisting, ParsedEmployee> {
  return {
    columns: EMPLOYEE_IMPORT_COLUMNS,
    required: ["nik"],
    existing,
    parse: (read, current) => {
      const nik = read("nik");
      if (!nik) return { issue: "NIK kosong", key: "", label: "" };
      const name = read("nama") || current?.name || "";
      if (!name) return { issue: "Nama kosong", key: nik, label: "" };

      // Blank keeps what the record has, as every optional column does.
      const rawEmail = read("email");
      const email = rawEmail
        ? employeeEmail(rawEmail)
        : (current?.email ?? null);
      if (email === false)
        return {
          issue: `Email "${rawEmail}" bukan alamat @${EMPLOYEE_EMAIL_DOMAIN}`,
          key: nik,
          label: name,
        };

      /** Resolve one catalogue reference — the same shape `unitTarget` uses. */
      const resolve = (
        column: EmployeeRefColumn,
        map: Map<string, { id: string; name: string }>,
        currentName: string | null | undefined
      ): Resolution => {
        const raw = read(column);
        if (!raw)
          return currentName ? map.get(currentName.toLowerCase()) : null;
        const found = map.get(raw.toLowerCase());
        if (found) return found;
        const ref = EMPLOYEE_REFS[column];
        if (!mayCreate(ref.kind)) return { missing: raw, label: ref.label };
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
       * A department is identified by its company and a position by its
       * department, so these two are not looked up by name.
       *
       * `MINING OPERATION` names a department under each company and `ADMIN`
       * names one under every department; a lookup on the bare name would
       * resolve to whichever row was loaded last and attach the person to a
       * plausible-looking stranger. The sheet already carries the qualifying
       * columns, so the key is built from them.
       *
       * Neither may be created from here, whatever the caller's grants. A new
       * one would have to be filed under a parent this import inferred, and a
       * department invented under the wrong company is not a row an operator
       * would notice — it is a department that looks right on the employee
       * screen and is missing from the roster of the company that expected it.
       * The same reasoning `kode_simper` already carries (D11).
       */
      const companyName = read("perusahaan") || current?.companyName || "";
      const departmentName =
        read("departemen") || current?.departmentName || "";
      const positionName = read("jabatan") || current?.positionName || "";

      const owned = (
        raw: string,
        key: string,
        map: Map<string, { id: string; name: string }>,
        label: string,
        because: string
      ): Resolution => {
        if (!raw) return null;
        return map.get(key.toLowerCase()) ?? { missing: raw, label, because };
      };

      const resolved = {
        cmp: resolve("perusahaan", catalogues.companies, current?.companyName),
        dpt: owned(
          departmentName,
          `${companyName}|${departmentName}`,
          catalogues.departments,
          "Departemen",
          `Departemen "${departmentName}" tidak ada di perusahaan "${companyName || "—"}". ` +
            `Departemen tidak pernah dibuat lewat import karyawan — tambahkan dulu ` +
            `di menu Departemen di bawah perusahaan yang benar, lalu import ulang.`
        ),
        pos: owned(
          positionName,
          `${companyName}|${departmentName}|${positionName}`,
          catalogues.positions,
          "Jabatan",
          `Jabatan "${positionName}" tidak ada di departemen "${departmentName || "—"}". ` +
            `Jabatan tidak pernah dibuat lewat import karyawan — tambahkan dulu ` +
            `di menu Jabatan di bawah departemen yang benar, lalu import ulang.`
        ),
        mss: resolve("mess", catalogues.messes, current?.messName),
        spt: resolve("simper", catalogues.simperTypes, current?.simperTypeName),
      };

      for (const value of Object.values(resolved)) {
        if (value && "missing" in value)
          return {
            issue:
              value.because ??
              `${value.label} "${value.missing}" tidak ada di master, dan Anda tidak punya akses menambahnya — minta ditambahkan di menu masternya`,
            key: nik,
            label: value.missing,
          };
      }

      // The three required references. Blank on a new row fails it rather than
      // writing a null column, because the database would refuse it anyway. A
      // pending one counts as present — it will exist before anything is
      // written. Mess and permit type are not among them: living off site and
      // holding no permit are both real states.
      const required = [
        [resolved.cmp, "Perusahaan"],
        [resolved.pos, "Jabatan"],
        [resolved.dpt, "Departemen"],
      ] as const;
      for (const [value, label] of required) {
        if (!value)
          return { issue: `${label} wajib diisi`, key: nik, label: "" };
      }

      if (restrictTo) {
        // Where the row would put them.
        const target = resolved.dpt as { id: string; name: string };
        if (target.id !== restrictTo.id)
          return {
            issue: `Departemen "${target.name}" bukan departemen Anda — akun ini hanya boleh menulis ke "${restrictTo.name}"`,
            key: nik,
            label: target.name,
          };
        // Where they are now. A NIK from a neighbouring department is refused
        // even when the sheet files them correctly, because the import would
        // otherwise be a transfer nobody over there agreed to.
        if (current && current.departmentName !== restrictTo.name)
          return {
            issue: `NIK ${nik} terdaftar di departemen "${current.departmentName}" — pemindahan antar departemen tidak lewat import`,
            key: nik,
            label: current.name,
          };
      }

      type Ref = { id: string | null; name: string };
      const pending: PendingRef[] = [];
      const ref = (value: Resolution): Ref => {
        if (!value) return { id: null, name: "" };
        if ("pending" in value) {
          pending.push(value.pending);
          return { id: null, name: value.pending.name };
        }
        return value as { id: string; name: string };
      };

      const cmp = ref(resolved.cmp);
      const pos = ref(resolved.pos);
      const dpt = ref(resolved.dpt);
      const mss = resolved.mss ? ref(resolved.mss) : null;
      const spt = resolved.spt ? ref(resolved.spt) : null;

      /**
       * The qualification codes, from one multi-valued cell (design D11).
       *
       * A blank cell keeps whatever the record holds, the same rule every other
       * optional column follows here — otherwise a file that simply omits the
       * column would strip every operator of every qualification, which is the
       * failure mode this product is built to prevent and which produces no
       * error at all.
       *
       * An unknown code is the one reference that is never offered for
       * creation. The asymmetry is deliberate and the issue text has to explain
       * it, because five columns offering an addition and one refusing reads as
       * a bug otherwise.
       */
      const rawSkills = read("kode_simper");
      const skillNames: string[] = [];
      const skillIds: string[] = [];
      if (rawSkills) {
        const seenSkill = new Set<string>();
        for (const piece of rawSkills.split(SKILL_SEPARATOR)) {
          const code = piece.trim();
          if (!code) continue;
          // The same code twice in one cell is one assignment.
          if (seenSkill.has(code.toLowerCase())) continue;
          seenSkill.add(code.toLowerCase());
          const found = catalogues.simperCodes.get(code.toLowerCase());
          if (!found)
            return { issue: UNKNOWN_SKILL_ISSUE(code), key: nik, label: code };
          skillNames.push(found.name);
          skillIds.push(found.id);
        }
      } else if (current) {
        for (const code of current.skills) {
          const found = catalogues.simperCodes.get(code.toLowerCase());
          if (found) {
            skillNames.push(found.name);
            skillIds.push(found.id);
          }
        }
      }
      skillNames.sort();

      const dates: Record<string, string | null> = {};
      for (const [column, currentValue] of [
        ["tanggal_masuk", current?.joinDate],
        ["simper_exp", current?.simperExp],
        ["mcu_exp", current?.mcuExp],
      ] as const) {
        const value = dateValue(read(column), currentValue);
        if ("issue" in value)
          return { issue: value.issue, key: nik, label: name };
        dates[column] = value.date;
      }

      const rawStatus = read("status");
      const status = rawStatus
        ? matchIn(EMPLOYEE_STATUSES, rawStatus)
        : (current?.status ?? "aktif");
      if (!status)
        return {
          issue: `Status "${rawStatus}" bukan ${EMPLOYEE_STATUSES.join(" atau ")}`,
          key: nik,
          label: name,
        };

      const rawMcu = read("mcu");
      const mcu = rawMcu
        ? matchIn(MCU_RESULTS, rawMcu)
        : (current?.mcu ?? null);
      if (rawMcu && !mcu)
        return {
          issue: `Hasil MCU "${rawMcu}" bukan ${MCU_RESULTS.join(", ")}`,
          key: nik,
          label: name,
        };

      const rawBlood = read("golongan_darah");
      const blood = rawBlood
        ? matchIn(BLOOD_TYPES, rawBlood)
        : (current?.blood ?? null);
      if (rawBlood && !blood)
        return {
          issue: `Golongan darah "${rawBlood}" bukan ${BLOOD_TYPES.join(", ")}`,
          key: nik,
          label: name,
        };

      return {
        nik,
        name,
        companyId: cmp.id,
        companyName: cmp.name,
        positionId: pos.id,
        positionName: pos.name,
        departmentId: dpt.id,
        departmentName: dpt.name,
        messId: mss?.id ?? null,
        messName: mss?.name ?? null,
        simperTypeId: spt?.id ?? null,
        simperTypeName: spt?.name ?? null,
        joinDate: dates["tanggal_masuk"] ?? null,
        status,
        simperNo: read("simper_no") || (current?.simperNo ?? ""),
        simperExp: dates["simper_exp"] ?? null,
        skillIds,
        skillNames,
        license: read("lisensi") || (current?.license ?? ""),
        mcu: mcu ?? null,
        mcuExp: dates["mcu_exp"] ?? null,
        blood: blood ?? null,
        medical: read("riwayat_medis") || (current?.medical ?? ""),
        block: read("blok") || (current?.block ?? ""),
        room: read("kamar") || (current?.room ?? ""),
        phone: read("telepon") || (current?.phone ?? ""),
        emergency: read("kontak_darurat") || (current?.emergency ?? ""),
        email,
        pending,
      };
    },
    pendingOf: (p) => p.pending,
    keyOf: (p) => p.nik,
    labelOf: (p) => p.name,
    // No `nearMatch`: the key is a NIK, and two employee numbers differing by
    // one digit is the normal case rather than a suspicious one.
    diff: (current, parsed) => {
      const changes: MasterImportChange[] = [];
      const compare = (
        field: string,
        from: string | null,
        to: string | null
      ) => {
        if ((from ?? "") !== (to ?? "")) changes.push({ field, from, to });
      };
      compare("nama", current.name, parsed.name);
      compare("email", current.email, parsed.email);
      compare("perusahaan", current.companyName, parsed.companyName);
      compare("jabatan", current.positionName, parsed.positionName);
      compare("departemen", current.departmentName, parsed.departmentName);
      compare("mess", current.messName, parsed.messName);
      compare("simper", current.simperTypeName, parsed.simperTypeName);
      compare("tanggal_masuk", current.joinDate, parsed.joinDate);
      compare("status", current.status, parsed.status);
      compare("simper_no", current.simperNo, parsed.simperNo);
      compare("simper_exp", current.simperExp, parsed.simperExp);
      // Compared as a sorted joined list, so a reordered cell is not a change.
      compare(
        "kode_simper",
        skillText(current.skills),
        skillText(parsed.skillNames)
      );
      compare("lisensi", current.license, parsed.license);
      compare("mcu", current.mcu, parsed.mcu);
      compare("mcu_exp", current.mcuExp, parsed.mcuExp);
      compare("golongan_darah", current.blood, parsed.blood);
      compare("riwayat_medis", current.medical, parsed.medical);
      compare("blok", current.block, parsed.block);
      compare("kamar", current.room, parsed.room);
      compare("telepon", current.phone, parsed.phone);
      compare("kontak_darurat", current.emergency, parsed.emergency);
      return changes;
    },
  };
}

/**
 * An employee's email as typed: blank is `null`, a company address is stored
 * lowercased, anything else is `false` — the caller names the failure, since
 * a form answers 422 and a sheet fails the row.
 */
export function employeeEmail(raw: string): string | null | false {
  const value = raw.trim();
  if (!value) return null;
  return isEmployeeEmail(value) ? value.toLowerCase() : false;
}

/** The cell a set of qualification codes is written to and read back from. */
export const skillText = (codes: string[]): string =>
  [...codes].sort().join(`${SKILL_SEPARATOR} `);

function employeeSheet(): [ExcelJS.Workbook, ExcelJS.Worksheet] {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("karyawan");
  ws.columns = EMPLOYEE_IMPORT_COLUMNS.map((key) => ({
    header: key,
    key,
    width:
      key === "kontak_darurat" ||
      key === "kode_simper" ||
      key === "nama" ||
      key === "email"
        ? 32
        : 18,
  }));
  ws.getRow(HEADER_ROW).font = { bold: true };
  return [wb, ws];
}

/** One filled-in row, naming values the seed creates, so a first import lands. */
export async function employeeTemplate(): Promise<Buffer> {
  const [wb, ws] = employeeSheet();
  ws.addRow({
    nik: "503220421",
    nama: "Budi Santoso",
    email: `budi.santoso@${EMPLOYEE_EMAIL_DOMAIN}`,
    perusahaan: "PT Unggul Dinamika Utama",
    jabatan: "Driver OHT",
    departemen: "Mining Operation",
    tanggal_masuk: "2022-03-01",
    status: "aktif",
    simper: "F",
    simper_no: "F-2022-0421",
    simper_exp: "2027-03-14",
    kode_simper: skillText(["OHT 777", "OHT 773"]),
    lisensi: "SIM BII Umum",
    mcu: "Fit",
    mcu_exp: "2027-01-15",
    golongan_darah: "O",
    riwayat_medis: "",
    mess: "Mess A",
    blok: "Blok 1",
    kamar: "A-12",
    telepon: "0812-3456-7890",
    kontak_darurat: "Siti Santoso (istri) — 0813-1111-2222",
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function employeeWorkbook(
  rows: EmployeeExisting[]
): Promise<Buffer> {
  const [wb, ws] = employeeSheet();
  for (const row of rows)
    ws.addRow({
      nik: row.nik,
      nama: row.name,
      email: row.email ?? "",
      perusahaan: row.companyName,
      jabatan: row.positionName,
      departemen: row.departmentName,
      // Every optional value exports blank when absent, and a blank cell is
      // what the import reads back as "leave it alone" — so the round trip of
      // an employee with no mess stays without one rather than acquiring one.
      tanggal_masuk: row.joinDate ?? "",
      status: row.status,
      simper: row.simperTypeName ?? "",
      simper_no: row.simperNo,
      simper_exp: row.simperExp ?? "",
      kode_simper: skillText(row.skills),
      lisensi: row.license,
      mcu: row.mcu ?? "",
      mcu_exp: row.mcuExp ?? "",
      golongan_darah: row.blood ?? "",
      riwayat_medis: row.medical,
      mess: row.messName ?? "",
      blok: row.block,
      kamar: row.room,
      telepon: row.phone,
      kontak_darurat: row.emergency,
    });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
