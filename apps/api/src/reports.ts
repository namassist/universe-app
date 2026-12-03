/**
 * The Report menu's six reports, as rows — pure, over data already loaded.
 *
 * Which operator lands on which report is the whole of the feature's
 * judgement, so it lives here with no database in reach and is tested that
 * way. `report-data.ts` loads the inputs; the route and the workbook only ever
 * see the rows.
 *
 * Every person report is built from the board's audit lines (`board-audit`),
 * the same lines the Actual tab's audit table shows, so a sheet and the screen
 * behind it cannot name a different outcome for the same operator.
 */

import {
  INDUCTION_ROSTER_LABEL,
  NO_FINGER_LABEL,
  NO_FTW_READING_LABEL,
  SPARE_UNIT_LABEL,
  type ReportRow,
} from "@universe/contracts";

import type { AuditLine } from "./board-audit";
import { normalizeNik } from "./sources/nik";

/** How the board names a unit's formation when it belongs to none. */
const SUPPORT_FLEET_LABEL = "Fleet support";

/** savera's own word for "this person has not filled the form in". */
const NOT_FILLED_DECISION = "belum mengisi ftw";

/** An FTW reading as savera sent it — only the two texts the report prints. */
export type FtwText = {
  ftwDecision: string | null;
  sleepCategory: string | null;
};

/** A seat on the board nobody was put on. */
export type VacantSeat = {
  unitCode: string;
  simperCode: string | null;
  /** The formation's leader, from the board's own copy. */
  leaderCode: string | null;
  support: boolean;
  busCode: string | null;
  area: string | null;
};

const hhmm = (time: string | null) => (time ?? "").slice(0, 5);

const fleetLabel = (leaderCode: string | null, support: boolean) =>
  leaderCode ?? (support ? SUPPORT_FLEET_LABEL : "");

/** The four columns every person report opens with. */
function personCells(line: AuditLine, departments: Map<string, string>) {
  return {
    nik: line.row.nik,
    name: line.row.name,
    position: line.positionName,
    department: line.departmentId
      ? (departments.get(line.departmentId) ?? "")
      : "",
  };
}

/**
 * By name, case aside — the order a printed list is searched in. The board's
 * order (formation, then decision) is what the audit table is for; a report
 * is somebody looking a person up.
 */
const nameOrder = (a: string, b: string) =>
  a.localeCompare(b, "id", { sensitivity: "base" });
const byName = (a: AuditLine, b: AuditLine) =>
  nameOrder(a.row.name, b.row.name);

/**
 * Everyone who came to work and was cleared to, yet got no unit (owner,
 * 2026-10-07): rostered for the shift — which every audit line is — tapped in,
 * on time or late, and FTW passed or not asked of them.
 *
 * It used to list everyone the board placed nowhere, which put somebody who
 * never came beside somebody left without a seat. Those now have their own
 * reports — no tap is No Finger's, FTW holding them back is No FTW's — and
 * this one is the shortfall of units for people who were there.
 */
export function operatorNoEquipmentRows(
  lines: AuditLine[],
  departments: Map<string, string>
): ReportRow[] {
  return lines
    .filter(
      (l) =>
        (l.row.decision === "no-seat" || l.row.decision === "not-ready") &&
        l.row.finger !== "missing" &&
        (l.row.ftw === "pass" || l.row.ftw === "not-required")
    )
    .sort(byName)
    .map((l) => ({
      ...personCells(l, departments),
      simperMatrix: l.row.skills.join("; "),
    }));
}

/** STATUS SAVERA for one operator who did not pass. */
function saveraStatus(line: AuditLine, reading: FtwText | undefined): string {
  if (line.row.ftw === "missing" || !reading) return NO_FTW_READING_LABEL;
  if (line.row.ftw === "late")
    return `Terlambat FTW (${hhmm(line.row.sentAt)})`;
  if (reading.ftwDecision?.trim().toLowerCase() === NOT_FILLED_DECISION)
    return NO_FTW_READING_LABEL;
  /* savera's category, as savera spelled it — the report is read against
     savera's own screen, and a paraphrase is one more thing to reconcile. */
  return (
    reading.sleepCategory?.trim() ||
    reading.ftwDecision?.trim() ||
    NO_FTW_READING_LABEL
  );
}

/**
 * Everyone who tapped in — on time or late — and whose FTW did not pass for
 * the unit that applied to them (owner, 2026-10-09). The report answers "who
 * came and could not work for want of an FTW"; someone who never tapped in
 * did not come, and is Operator No Finger's to list. A unit that asks for no
 * FTW (`not-required`) puts nobody here: the engine never held it against
 * them, and the report must not either. A late upload still counts as not
 * passed.
 *
 * `readings` is keyed by normalized NIK — the only key savera shares with us.
 */
export function operatorNoFtwRows(
  lines: AuditLine[],
  departments: Map<string, string>,
  readings: Map<string, FtwText>
): ReportRow[] {
  return lines
    .filter(
      (l) =>
        l.row.finger !== "missing" &&
        l.row.ftw !== "pass" &&
        l.row.ftw !== "not-required"
    )
    .sort(byName)
    .map((l) => {
      const { nik, name, position, department } = personCells(l, departments);
      return {
        nik,
        name,
        roster: l.rosterCode,
        position,
        department,
        saveraStatus: saveraStatus(l, readings.get(normalizeNik(nik))),
      };
    });
}

/**
 * Everyone who did not tap in before the deadline: no tap reads "No Finger",
 * a late one reads the time it came (owner, 2026-09-24).
 */
export function operatorNoFingerRows(
  lines: AuditLine[],
  departments: Map<string, string>
): ReportRow[] {
  return lines
    .filter((l) => l.row.finger !== "pass")
    .sort(byName)
    .map((l) => {
      const { nik, name, position, department } = personCells(l, departments);
      return {
        nik,
        name,
        roster: l.rosterCode,
        position,
        department,
        jamIn:
          l.row.finger === "late" && l.row.tappedAt
            ? hhmm(l.row.tappedAt)
            : NO_FINGER_LABEL,
      };
    });
}

/**
 * Every rostered operator who took part and the seat they ended on. Someone
 * placed nowhere reads SPARE, the word their slip carries, and nothing else:
 * their standing formation is not where they worked, and printing it beside
 * SPARE would say they did.
 *
 * Whoever never tapped and holds no seat is left out (owner, 2026-10-11): they
 * did not take part in the muster, and Operator No Finger is where they are
 * listed. A late tap is still an arrival and stays; so does somebody placed
 * on a unit by hand without a tap, or the report would disagree with the
 * board.
 */
export function finalValidationRows(
  lines: AuditLine[],
  departments: Map<string, string>
): ReportRow[] {
  const tookPart = (l: AuditLine) =>
    l.row.tappedAt !== null || l.row.actualUnitCode !== null;
  return lines
    .filter(tookPart)
    .sort(byName)
    .map((l) => {
      const placed = l.row.actualUnitCode !== null;
      return {
        ...personCells(l, departments),
        /* The first tap, late or not — the arrival the slip states. */
        jamIn: l.row.tappedAt ? hhmm(l.row.tappedAt) : NO_FINGER_LABEL,
        unit: l.row.actualUnitCode ?? SPARE_UNIT_LABEL,
        fleet: placed
          ? fleetLabel(l.row.fleetLeaderCode, l.row.fleetSupport)
          : "",
        bus: placed ? (l.busCode ?? "") : "",
        location: placed ? (l.area ?? "") : "",
      };
    });
}

/** Someone held on standby for today's induction, as the register has them. */
export type InductionHolder = {
  nik: string;
  name: string;
  position: string | null;
  departmentId: string | null;
};

/**
 * JAM TIDUR: the sleep category Universe worked out from savera's rules —
 * the template's own words (Dapat Bekerja, Istirahat Minimal 1 Jam…). No
 * reading, or savera's "not filled in", reads Belum FTW, as on Operator No
 * FTW.
 */
function sleepStatus(reading: FtwText | undefined): string {
  if (!reading) return NO_FTW_READING_LABEL;
  if (reading.ftwDecision?.trim().toLowerCase() === NOT_FILLED_DECISION)
    return NO_FTW_READING_LABEL;
  return reading.sleepCategory?.trim() || NO_FTW_READING_LABEL;
}

/**
 * Everyone held on standby for today's induction (owner, 2026-10-30) — the
 * first day back from leave. Who is held is decided by the loader; this only
 * prints them. ROSTER is always IN: the day is induction whatever shift the
 * roster had them on. KETERANGAN is left for a hand on the printed sheet.
 *
 * `readings` is keyed by normalized NIK — the only key savera shares with us.
 */
export function inductionOperatorRows(
  holders: InductionHolder[],
  departments: Map<string, string>,
  readings: Map<string, FtwText>
): ReportRow[] {
  return [...holders]
    .sort((a, b) => nameOrder(a.name, b.name))
    .map((h) => ({
      nik: h.nik,
      name: h.name,
      position: h.position ?? "",
      roster: INDUCTION_ROSTER_LABEL,
      department: h.departmentId ? (departments.get(h.departmentId) ?? "") : "",
      sleepStatus: sleepStatus(readings.get(normalizeNik(h.nik))),
      remarks: "",
    }));
}

/** A position a report can be narrowed to, and where it belongs. */
export type PositionOption = { id: string; name: string; department: string };

/** The positions asked for (any of) and refused (none of), by id. */
export type PositionFilter = {
  anyOf: readonly string[];
  noneOf: readonly string[];
};

const optionOrder = (a: PositionOption, b: PositionOption) =>
  a.name.localeCompare(b.name) || a.department.localeCompare(b.department);

/**
 * A report narrowed by position, and the positions it can be narrowed to
 * (owner, 2026-10-11; several and "none of", `docs/table-filter-api.md` §2.7).
 *
 * By id, never by name: a name may hold a comma, which splits a query array,
 * and two departments may each have a position of the same name. The choices
 * are read before the narrowing, so picking one never makes the others vanish
 * from the list; and only positions the rows actually hold are offered, so
 * every choice yields rows. "None of" keeps a row whose position is unknown.
 * A blank id means nothing, as on every list.
 */
export function narrowToPositions<R>(
  rows: readonly R[],
  positionOf: (row: R) => PositionOption | undefined,
  filter: PositionFilter
): { rows: R[]; positions: PositionOption[] } {
  const offered = new Map<string, PositionOption>();
  for (const row of rows) {
    const position = positionOf(row);
    if (position) offered.set(position.id, position);
  }
  const anyOf = new Set(filter.anyOf.filter(Boolean));
  const noneOf = new Set(filter.noneOf.filter(Boolean));
  const kept = rows.filter((row) => {
    const id = positionOf(row)?.id;
    if (anyOf.size && !(id && anyOf.has(id))) return false;
    return !(id && noneOf.has(id));
  });
  return { rows: kept, positions: [...offered.values()].sort(optionOrder) };
}

/** Formations by leader code, then support, then no fleet. */
function formationRank(seat: VacantSeat): string {
  if (seat.leaderCode) return `0${seat.leaderCode}`;
  return seat.support ? "1" : "2";
}

/**
 * Every unit on the board nobody was put on, read the way the board reads:
 * formation by formation, unit by unit.
 */
export function equipmentNoOperatorRows(seats: VacantSeat[]): ReportRow[] {
  return [...seats]
    .sort(
      (a, b) =>
        formationRank(a).localeCompare(formationRank(b)) ||
        a.unitCode.localeCompare(b.unitCode)
    )
    .map((s) => ({
      unit: s.unitCode,
      simperCode: s.simperCode ?? "",
      fleet: fleetLabel(s.leaderCode, s.support),
      bus: s.busCode ?? "",
      location: s.area ?? "",
    }));
}
