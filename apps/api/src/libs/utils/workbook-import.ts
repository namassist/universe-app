/**
 * The engine every preview-then-commit spreadsheet import shares: reading a
 * workbook, validating it against a target, and spotting near-matches. What a
 * sheet is read *into* belongs to the module that owns it: the catalogues
 * (`modules/master/service.ts`), the unit registry
 * (`modules/fleet/units-import.ts`, design D10) and the employee register
 * (`modules/roster/employees-import.ts`, employee D11).
 *
 * It is pure and touches no database: a module hands it the current rows and
 * gets back a preview. A file it cannot read comes back as a `ParseFailure`
 * value, never thrown.
 *
 * What is different from the account import is what an unknown value *means*.
 * With foreign keys in place a row naming `BIGDIGER` cannot be written as it
 * stands, and the choice is between creating that class and refusing the row.
 *
 * It offers to create it, and reports the offer. The danger a plain refusal
 * guarded against is real — a catalogue that fills itself from misspellings is
 * the failure D2 exists to prevent, and the symptom is an idle machine rather
 * than an error — but refusal paid for it by making an empty database
 * unfillable without six imports in the right order. So the value still never
 * appears silently: it is collected into `newMasters`, counted by how many rows
 * wanted it, surfaced as a warning row, and written only after the operator
 * confirms. A caller without `manage` on that catalogue gets the old refusal;
 * the offer is a convenience, not a way around the master's permissions.
 */

import ExcelJS from "exceljs";
import type {
  ImportErrorRow,
  MasterImportChange,
  MasterImportPreview,
  MasterImportPreviewRow,
  MasterKind,
  PendingMaster,
} from "@universe/contracts";

import {
  missingColumnsFailure,
  unknownColumnsFailure,
  type ParseFailure,
} from "./import-columns";

/** The row of a sheet that holds its column names. */
export const HEADER_ROW = 1;

function danger(
  row: number,
  key: string,
  label: string,
  issue: string
): ImportErrorRow {
  return {
    row: String(row),
    nik: key || "—",
    emp: label || "—",
    issue,
    badgeVariant: "danger",
    badge: "Error",
  };
}

/**
 * The same row shape at a lower severity: the file still imports, but only
 * because something will be added to a master to make it possible.
 */
function warn(
  row: number,
  key: string,
  label: string,
  issue: string
): ImportErrorRow {
  return {
    row: String(row),
    nik: key || "—",
    emp: label || "—",
    issue,
    badgeVariant: "warning",
    badge: "Master baru",
  };
}

/* ------------------------------------------------------- near-match detection

   The catalogue's own defence against the thing auto-creation makes possible.
   Offering to create `excavtor` next to an existing `EXCAVATOR` is how a
   catalogue fills with near-duplicates, and the operator is the only one who
   can tell a typo from a name that is genuinely new.

   It only ever annotates. `DT R10` and `DT R12` differ by one character and are
   both real, so any threshold tight enough to catch `excavtor` also flags real
   pairs — which is fine for a warning and would be unusable as a refusal. */

/** Levenshtein distance, the two-row variant: O(a·b) time, O(b) space. */
function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const substitution = prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, substitution);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length]!;
}

/**
 * How alike two names are, 0 to 1, relative to the longer one.
 *
 * Relative rather than absolute, because one wrong character means something
 * different at four letters than at forty: `EXC`/`EXO` is a third of the name.
 */
export function similarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (!longest) return 1;
  return 1 - editDistance(a, b) / longest;
}

/** Anything this alike is worth pointing at. Tuned so `excavtor`/`EXCAVATOR` (0.89) lands. */
const NEAR_MATCH = 0.8;

/**
 * The closest existing name to `candidate`, or null if nothing is close.
 *
 * Compared lowercased, since a difference of case alone is not a near match —
 * it is an exact one, and would have resolved long before reaching here.
 */
export function nearestName(
  candidate: string,
  existing: Iterable<string>
): string | null {
  const needle = candidate.toLowerCase();
  let best: string | null = null;
  let bestScore = NEAR_MATCH;
  for (const name of existing) {
    const score = similarity(needle, name.toLowerCase());
    if (score >= 1) return null;
    if (score > bestScore) {
      bestScore = score;
      best = name;
    }
  }
  return best;
}

/**
 * A date cell as `YYYY-MM-DD`.
 *
 * Read from UTC parts, which is how ExcelJS parses a date cell. A local-time
 * read shifts the day by one either side of midnight for anyone east or west of
 * UTC, and a join date silently off by a day is the kind of error nobody
 * notices until it matters.
 */
function isoDate(value: Date): string {
  const month = String(value.getUTCMonth() + 1).padStart(2, "0");
  const day = String(value.getUTCDate()).padStart(2, "0");
  return `${value.getUTCFullYear()}-${month}-${day}`;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  // Before the generic object branch: a real date cell is an object with none
  // of the members checked below, so it would otherwise read as empty — and a
  // blank date column silently wipes a date rather than failing loudly.
  if (value instanceof Date) return isoDate(value);
  if (typeof value === "object") {
    if ("text" in value && typeof value.text === "string")
      return value.text.trim();
    if ("result" in value) return String(value.result ?? "").trim();
    if ("richText" in value)
      return value.richText
        .map((r) => r.text)
        .join("")
        .trim();
    return "";
  }
  return String(value).trim();
}

/**
 * How a boolean column reads.
 *
 * Spreadsheets are not typed: the same column comes back as a real boolean from
 * one editor, "TRUE" from another, and "Ya" from an operator filling it in by
 * hand. Anything unrecognised falls back to the row's current value rather than
 * to `false`, so a blank cell never silently deactivates a record.
 */
export function boolCell(raw: string, fallback: boolean): boolean {
  const value = raw.toLowerCase();
  if (["true", "ya", "y", "1", "aktif", "yes"].includes(value)) return true;
  if (["false", "tidak", "n", "0", "nonaktif", "no"].includes(value))
    return false;
  return fallback;
}

export const boolText = (value: boolean): string => (value ? "TRUE" : "FALSE");

/* -------------------------------------------------------------- the target */

/**
 * What a spreadsheet is being read into.
 *
 * Both catalogues and units go through one parser, differing only in their
 * columns, how a row is keyed, and how a row's fields are read — so those three
 * are the parameters and the two-pass structure below is written once.
 */
export type ImportTarget<TRow, TParsed> = {
  columns: readonly string[];
  /** Columns that must be present; others may be omitted from the file. */
  required: readonly string[];
  /** Existing rows, keyed lowercase — the same comparison the index uses. */
  existing: Map<string, TRow>;
  /** Read one spreadsheet row, or say why it cannot be read. */
  parse: (
    read: (column: string) => string,
    current: TRow | undefined
  ) => TParsed | { issue: string; key: string; label: string };
  keyOf: (parsed: TParsed) => string;
  /**
   * How a row finds the record it would update, when that is more than the
   * required column.
   *
   * A department is identified by `company|name` and a position by
   * `company|department|name`, so matching on the name alone would pair a row
   * with a same-named record under a different owner and report a move as an
   * edit. Absent everywhere else, where the name *is* the identity.
   */
  existingKeyOf?: (read: (column: string) => string) => string;
  labelOf: (parsed: TParsed) => string;
  /** What a commit would change about an existing row. */
  diff: (current: TRow, parsed: TParsed) => MasterImportChange[];
  /**
   * Catalogue values this row referenced that do not exist yet.
   *
   * Absent for catalogue targets, which reference nothing. Reported per row so
   * an operator can see *where* the new value came from, and folded into
   * `newMasters` so the confirmation names each addition once rather than once
   * per row that mentions it.
   */
  pendingOf?: (parsed: TParsed) => PendingRef[];
  /**
   * An existing entry a *new* row's key looks like a misspelling of.
   *
   * Set for catalogues, where the key is the master entry itself and a near
   * duplicate is exactly the mistake worth catching. Left off for units, whose
   * keys are fleet numbers: `DT-101` beside `DT-102` is normal, and flagging
   * every consecutive code would drown the real warnings. A unit file's typos
   * are caught where they matter, on its references, through `pendingOf`.
   */
  nearMatch?: (key: string) => string | null;
};

/** One unresolved reference: which catalogue, what it was called, in whose column. */
export type PendingRef = {
  kind: MasterKind;
  name: string;
  /** The human column name — "Jenis", "Kode SIMPER" — for the warning text. */
  label: string;
  /** An existing entry in that catalogue this looks like a misspelling of. */
  similarTo?: string;
};

/**
 * What looking up one reference can come to. Spelled out rather than inferred:
 * the four cases are narrowed by `in` checks below, and an inferred union
 * collapses into one object of optional members that narrows to nothing.
 *
 * `null` is "the column was blank and there is no previous value" — only legal
 * for `kode_simper`. `undefined` cannot occur in practice but is what a `Map`
 * miss types as, and treating it as absent is the honest reading.
 */
export type Resolution =
  | { id: string; name: string }
  | { pending: PendingRef }
  | {
      missing: string;
      label: string;
      /**
       * Why it cannot simply be created, when the reason is not "you lack the
       * grant". A department and a position each belong to something, and the
       * sheet names that something in another column — so an unknown one is a
       * pairing that does not exist rather than a name nobody has typed yet.
       */
      because?: string;
    }
  | null
  | undefined;

/** An accepted row, with the values a commit would write. */
export type Accepted<TRow, TParsed> = {
  row: number;
  key: string;
  parsed: TParsed;
  /** The row this one would update, or `undefined` if it is new. */
  current: TRow | undefined;
  changed: boolean;
};

/**
 * Validate a workbook and describe what a commit would do. Touches no database.
 *
 * Returns the preview *and* the parsed values, so a commit re-runs this and
 * writes from `accepted` rather than reconstructing values out of the preview's
 * change list — which would only ever describe rows that already exist.
 *
 * Rows come back in file order with their original row numbers attached: an
 * operator fixing a 900-row spreadsheet works by row number, and a result they
 * have to map back themselves is not much better than none.
 */
export function validateWorkbook<TRow, TParsed extends object>(
  fileName: string,
  target: ImportTarget<TRow, TParsed>,
  workbook: ExcelJS.Workbook
):
  | { preview: MasterImportPreview; accepted: Accepted<TRow, TParsed>[] }
  | ParseFailure {
  const ws = workbook.worksheets[0];
  if (!ws)
    return { code: "empty_file", message: "File tidak berisi sheet apa pun" };

  const headers = (ws.getRow(HEADER_ROW).values as ExcelJS.CellValue[])
    .slice(1)
    .map((v) => cellText(v).toLowerCase())
    .filter((h) => h.length > 0);

  const unknown = headers.filter((h) => !target.columns.includes(h));
  if (unknown.length) return unknownColumnsFailure(unknown, target.columns);

  const missing = target.required.filter((c) => !headers.includes(c));
  if (missing.length)
    return missingColumnsFailure([...missing], target.columns);

  const columnIndex = new Map(headers.map((h, i) => [h, i + 1]));

  const rows: MasterImportPreviewRow[] = [];
  const accepted: Accepted<TRow, TParsed>[] = [];
  const errors: ImportErrorRow[] = [];
  const warnings: ImportErrorRow[] = [];
  const seen = new Map<string, number>();
  // Keyed by catalogue *and* lowercased name, because "DUMTRUCK" in the jenis
  // column and in the model column are two different additions, while
  // "DUMTRUCK" and "dumtruck" in the same column are one.
  const pending = new Map<string, PendingMaster>();
  let unchangedCount = 0;

  for (let n = HEADER_ROW + 1; n <= ws.rowCount; n++) {
    const excelRow = ws.getRow(n);
    const read = (column: string) => {
      const index = columnIndex.get(column);
      return index ? cellText(excelRow.getCell(index).value) : "";
    };

    // A wholly blank line is filler, not a row an operator meant to write.
    if (target.columns.every((c) => read(c) === "")) continue;

    const keyColumn = target.required[0]!;
    const rawKey = (
      target.existingKeyOf ? target.existingKeyOf(read) : read(keyColumn)
    ).toLowerCase();
    const current = target.existing.get(rawKey);

    const parsed = target.parse(read, current);
    if ("issue" in parsed) {
      errors.push(danger(n, parsed.key, parsed.label, parsed.issue));
      continue;
    }

    const key = target.keyOf(parsed);
    const label = target.labelOf(parsed);

    // A file naming the same record twice would have the second write silently
    // win, so it is refused with the row that already claimed it.
    const firstSeen = seen.get(key.toLowerCase());
    if (firstSeen !== undefined) {
      errors.push(
        danger(
          n,
          key,
          label,
          `Ganda dalam file ini — sudah ada di baris ${firstSeen}`
        )
      );
      continue;
    }
    seen.set(key.toLowerCase(), n);

    const existing = target.existing.get(key.toLowerCase());
    const changes = existing ? target.diff(existing, parsed) : [];
    const changed = !existing || changes.length > 0;

    // A row matching an existing record in every field is a no-op: it is listed
    // like any other but counted apart from the two that would be written, so
    // re-importing an untouched export reads "0 new, 0 changed, 0 errors"
    // without the file appearing to have gone unread.
    rows.push({
      row: n,
      kind: !existing ? "new" : changed ? "updated" : "unchanged",
      key,
      label,
      // Read back off the sheet rather than rebuilt from the parsed values, so
      // this shows what the operator typed and not what it was understood as.
      data: target.columns
        .map((c) => read(c))
        .filter((v) => v !== "")
        .join(" - "),
      changes,
    });
    if (!changed) unchangedCount++;

    // Only for a row that would create something. An update already names the
    // record it is updating, so "looks like X" is noise there.
    const near = existing ? null : target.nearMatch?.(key);
    if (near)
      warnings.push(
        warn(
          n,
          key,
          near,
          `"${key}" mirip dengan "${near}" yang sudah ada — pastikan ini memang entri baru, bukan salah ketik`
        )
      );

    // One warning per row per unresolved reference, and one `newMasters` entry
    // per distinct value however many rows named it.
    for (const ref of target.pendingOf?.(parsed) ?? []) {
      warnings.push(
        warn(
          n,
          key,
          ref.name,
          ref.similarTo
            ? `${ref.label} "${ref.name}" mirip dengan "${ref.similarTo}" yang sudah ada — kalau salah ketik perbaiki dulu, kalau memang beda akan ditambahkan sebagai entri baru`
            : `${ref.label} "${ref.name}" belum ada di master — akan ditambahkan saat import`
        )
      );
      const mapKey = `${ref.kind} ${ref.name.toLowerCase()}`;
      const already = pending.get(mapKey);
      if (already) already.rows++;
      else
        pending.set(mapKey, {
          kind: ref.kind,
          name: ref.name,
          rows: 1,
          ...(ref.similarTo ? { similarTo: ref.similarTo } : {}),
        });
    }

    accepted.push({ row: n, key, parsed, current: existing, changed });
  }

  return {
    preview: {
      fileName,
      newCount: rows.filter((r) => r.kind === "new").length,
      updatedCount: rows.filter((r) => r.kind === "updated").length,
      unchangedCount,
      errorCount: errors.length,
      rows,
      errors,
      warnings,
      newMasters: [...pending.values()],
    },
    accepted,
  };
}

export async function readWorkbook(
  bytes: ArrayBuffer
): Promise<ExcelJS.Workbook | ParseFailure> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes);
  } catch {
    return {
      code: "unreadable_file",
      message: "File tidak bisa dibaca sebagai spreadsheet .xlsx",
    };
  }
  return wb;
}
