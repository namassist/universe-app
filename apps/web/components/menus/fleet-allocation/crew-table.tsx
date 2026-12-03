"use client";

import * as React from "react";

import { rosterCodeKind, type RosterCode } from "@universe/contracts";

import { shiftKindLabel, useI18n, type Dict } from "@/lib/i18n";
import type { PlanBoard } from "@/lib/queries/fleet-allocation";
import { rosterCodeLabel } from "@/lib/roster-data";
import { AsyncSelect } from "@/components/ui/async-select";
import { Badge } from "@/components/ui/badge";
import { Pagination, usePagination } from "@/components/ui/pagination";
import {
  FootSum,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarTitle,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import { CheckFilter } from "./check-filter";
import { inAllocation, worksShift, type ShiftChoice } from "./data";

/** One operator, as a row states them. */
export type CrewMember = {
  nik: string;
  name: string;
  departmentName: string;
  /** SIMPER codes held, by name — the same set a unit is matched on. */
  skills: string[];
  /** Today's roster code, or null when the roster does not know them. */
  rosterCode: RosterCode | null;
  /** On light duty: planned, but never allocated a unit for the day. */
  standby: boolean;
};

/**
 * One row of the crew list: a unit with its standing operators, or a spare.
 *
 * A row is a **unit**, not a person (owner, 2026-09-16). The table has to
 * agree with the fleet setting and with the board above it, and only a
 * unit-shaped row can: a person-shaped one dropped a whole machine from the
 * list the moment both its operators were on leave — which is exactly the
 * machine somebody opens this screen to find. Spares hold nothing, so they
 * keep one row each, marked SPARE in the unit column the way their slip reads.
 */
export type CrewRow = {
  key: string;
  /** Null for a spare — the one row kind that is about a person. */
  unitCode: string | null;
  fleetLeader: string | null;
  /**
   * Crewed without a formation — a dozer, a water truck, a spare digger.
   *
   * Separate from `fleetLeader` being null, which covers two different units:
   * a support machine, and one the fleet setting left out of every formation.
   * The board names them apart, so the table does too.
   */
  fleetSupport: boolean;
  /**
   * Whether allocation is about this machine at all.
   *
   * The same rule the engine and the provisional wall apply: active, not
   * broken down, and either in a formation or flagged support. A unit outside
   * it keeps its row — the fleet setting gave it an answer and a machine
   * should not go quiet unnoticed — but it is never called empty, because
   * nobody will ever be sent to fill it (see `fleet-scope.ts`).
   */
  inAllocation: boolean;
  /** In service; an inactive unit is here only because the plan holds someone. */
  active: boolean;
  area: string | null;
  /** A unit holds 0–2 of them; a spare row holds exactly himself. */
  crew: CrewMember[];
};

/** Sentinels for the two groups of units that carry no leader code. */
const SUPPORT = "~support";
const NO_FLEET = "~none";

/** What the fleet filter matches a row on. */
function fleetKeyOf(row: CrewRow): string | null {
  if (row.fleetLeader) return row.fleetLeader;
  if (!row.unitCode) return null;
  return row.fleetSupport ? SUPPORT : NO_FLEET;
}

/** Whether the roster puts this operator on the shift being prepared. */
const onShift = (member: CrewMember, shift: ShiftChoice): boolean =>
  !member.standby && worksShift(member.rosterCode, shift);

/**
 * A unit nobody will drive on the shift being prepared.
 *
 * Judged against that shift rather than against the day as a whole, because
 * that is the question: a unit whose only working operator is on nights is
 * just as empty at the morning muster as one whose crew is all on leave. With
 * "Semua shift" chosen it widens back to nobody working at all.
 */
function vacant(row: CrewRow, shift: ShiftChoice): boolean {
  return row.inAllocation && !row.crew.some((c) => onShift(c, shift));
}

const memberOf = (person: {
  nik: string;
  name: string;
  departmentName: string;
  skills: string[];
  rosterCode: string | null;
  standby?: boolean;
}): CrewMember => ({
  nik: person.nik,
  name: person.name,
  departmentName: person.departmentName,
  skills: person.skills,
  rosterCode: (person.rosterCode as RosterCode | null) ?? null,
  standby: !!person.standby,
});

/**
 * The crew, from the composed PLAN board.
 *
 * Every unit the board carries is a row — including one nobody is paired to,
 * because the three readings of a formation (fleet setting, board, this
 * table) have to name the same machines. The spares follow, by name.
 */
export function crewRows(board: PlanBoard | undefined): CrewRow[] {
  if (!board) return [];
  const areaOf = new Map(board.fleets.map((f) => [f.id, f.area]));
  const units: CrewRow[] = board.units.map((unit) => ({
    key: `unit:${unit.code}`,
    unitCode: unit.code,
    fleetLeader: unit.fleet?.leaderCode ?? null,
    fleetSupport: unit.fleetSupport,
    inAllocation: inAllocation(unit),
    active: unit.active,
    area: unit.fleet ? (areaOf.get(unit.fleet.id) ?? null) : null,
    crew: unit.slots.map(memberOf),
  }));
  /* Formations, then support, then no fleet — the fleet filter's own order.
     A group number rather than a sentinel string: `localeCompare` sorts
     punctuation before letters, so a `~` prefix put both groups first. */
  const group = (r: CrewRow) => (r.fleetLeader ? 0 : r.fleetSupport ? 1 : 2);
  units.sort(
    (a, b) =>
      group(a) - group(b) ||
      (a.fleetLeader ?? "").localeCompare(b.fleetLeader ?? "") ||
      (a.unitCode ?? "").localeCompare(b.unitCode ?? "")
  );
  const spares: CrewRow[] = board.spares
    .map((s) => ({
      key: `spare:${s.nik}`,
      unitCode: null,
      fleetLeader: null,
      fleetSupport: false,
      inAllocation: false,
      active: true,
      area: null,
      crew: [memberOf(s)],
    }))
    .sort((a, b) => a.crew[0]!.name.localeCompare(b.crew[0]!.name));
  return [...units, ...spares];
}

/** The shift filter's choices — the board and the crew table read the same
    pairings, so they offer the same three. */
export function shiftChoiceOptions(
  t: Dict
): { value: ShiftChoice; label: string }[] {
  return [
    { value: "all", label: t.faCrewShiftAll },
    { value: "day", label: shiftKindLabel(t, "day") },
    { value: "night", label: shiftKindLabel(t, "night") },
  ];
}

/** How a fleet reads on screen: its leader's code, or the group's name. */
function fleetLabel(t: Dict, key: string): string {
  if (key === SUPPORT) return t.faSupport;
  if (key === NO_FLEET) return t.faCrewNoFleet;
  return key;
}

const Dash = () => (
  <span className="font-mono text-xs text-(--text-tertiary)">—</span>
);

/** The roster code as a badge — colour follows whether it is a working day. */
export function RosterBadge({
  t,
  code,
}: {
  t: Dict;
  code: RosterCode | null | undefined;
}) {
  if (!code) return <Dash />;
  const kind = rosterCodeKind(code);
  const shift = kind === "day" || kind === "night";
  return (
    <Badge
      variant={shift ? "success" : "warning"}
      title={rosterCodeLabel(t, code)}
      className="font-mono"
    >
      {code}
    </Badge>
  );
}

/**
 * The crew list under the PLAN board.
 *
 * It replaces the pool of spare cards, which showed only the half of the
 * workforce that holds nothing: a supervisor preparing a shift asks which
 * machine has who on it today, and half an answer to that sent them to the
 * board to reconstruct the other half by hand.
 *
 * Every filter is client-side over the board's own payload. The board already
 * carries the whole register and the whole pool, so a second, paginated
 * endpoint would only add a way for the two halves of one screen to disagree.
 */
export function CrewTable({
  board,
  shift: shiftF,
  onShift: setShiftF,
  onLocate,
}: {
  board: PlanBoard | undefined;
  /** Shared with the board above, so a card and its row call the same unit vacant. */
  shift: ShiftChoice;
  onShift: (shift: ShiftChoice) => void;
  /** Brings the board to this unit's card — where its operator is changed. */
  onLocate?: (unitCode: string) => void;
}) {
  const { t } = useI18n();
  const all = React.useMemo(() => crewRows(board), [board]);

  const [q, setQ] = React.useState("");
  const [deptF, setDeptF] = React.useState("all");
  const [fleetF, setFleetF] = React.useState("all");
  const [kindF, setKindF] = React.useState("all");
  const [vacantF, setVacantF] = React.useState("all");
  const [skillF, setSkillF] = React.useState<string[]>([]);

  /* Each filter offers what the data holds and nothing else: an option that
     can only ever return zero rows is a promise the table cannot keep. */
  const everyone = React.useMemo(() => all.flatMap((r) => r.crew), [all]);
  const depts = React.useMemo(
    () => [...new Set(everyone.map((c) => c.departmentName))].sort(),
    [everyone]
  );
  const skills = React.useMemo(
    () => [...new Set(everyone.flatMap((c) => c.skills))].sort(),
    [everyone]
  );
  /* Formations by leader code, then the two groups the board also offers —
     support and no-fleet — each only when such a unit exists. */
  const fleets = React.useMemo(() => {
    const leaders = [
      ...new Set(all.map((r) => r.fleetLeader).filter(Boolean)),
    ].sort() as string[];
    const rest: string[] = [];
    if (all.some((r) => r.unitCode && !r.fleetLeader && r.fleetSupport))
      rest.push(SUPPORT);
    if (all.some((r) => r.unitCode && !r.fleetLeader && !r.fleetSupport))
      rest.push(NO_FLEET);
    return [...leaders, ...rest];
  }, [all]);

  const needle = q.trim().toLowerCase();
  const shown = React.useMemo(
    () =>
      all.filter((r) => {
        if (kindF === "held" && !r.unitCode) return false;
        if (kindF === "spare" && r.unitCode) return false;
        if (fleetF !== "all" && fleetKeyOf(r) !== fleetF) return false;
        /* The shift never removes a unit — it only decides which operator
           counts as present, and so whether the unit reads as empty. Removing
           it was the first version's mistake: a unit whose day operator is on
           leave vanished from the morning list, which is precisely the unit
           the morning list is for. A spare is a person, though, so for him
           the shift still filters. */
        if (!r.unitCode && !onShift(r.crew[0]!, shiftF)) return false;
        if (vacantF === "vacant" && !vacant(r, shiftF)) return false;
        if (deptF !== "all" && !r.crew.some((c) => c.departmentName === deptF))
          return false;
        /* Any, not all: a unit asks for one code, so an operator holding any
           of the ticked ones answers the question being asked. */
        if (
          skillF.length &&
          !r.crew.some((c) => skillF.some((code) => c.skills.includes(code)))
        )
          return false;
        if (!needle) return true;
        /* The unit code searches too — "DT4017" is how somebody asks after a
           machine whose operators they do not know by name. */
        return (
          Boolean(r.unitCode?.toLowerCase().includes(needle)) ||
          r.crew.some(
            (c) =>
              c.name.toLowerCase().includes(needle) ||
              c.nik.toLowerCase().includes(needle)
          )
        );
      }),
    [all, deptF, fleetF, kindF, shiftF, vacantF, skillF, needle]
  );

  const idle = shown.filter((r) => vacant(r, shiftF)).length;
  const pg = usePagination(shown, "25");

  return (
    <Panel>
      <Toolbar className="mb-2">
        <ToolbarTitle>
          {t.faCrewTitle} ({shown.length}/{all.length})
        </ToolbarTitle>
      </Toolbar>
      {/* A row of its own, as wide as the table under it.
          Squeezed into the toolbar beside the title, seven controls collapsed
          into a huddle at the right edge and each read as narrow as its
          longest word allowed. Here they share the width evenly — the search
          taking two shares, because a name is longer than any option.

          Left to right the question narrows, and the two subjects stay apart:
          first the people (who, when, which permits), then the machines
          (formation, condition). The search sits last, where every other
          toolbar in the app keeps it.

          `autoComplete="off"` on each select is load-bearing: a native select
          keeps its previous value across a reload (the browser restores form
          state), so the table would open filtered by whatever the last reader
          chose, with nothing on screen saying so. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <AsyncSelect
          ariaLabel={t.faCrewKindAll}
          wrapperClassName="min-w-[150px] flex-1"
          className="h-10"
          value={kindF}
          onChange={(o) => {
            if (o) setKindF(o.value);
          }}
          options={[
            { value: "all", label: t.faCrewKindAll },
            { value: "held", label: t.faCrewHeld },
            { value: "spare", label: t.faCrewSpare },
          ]}
        />
        <AsyncSelect
          ariaLabel={t.faCrewShiftAll}
          wrapperClassName="min-w-[150px] flex-1"
          className="h-10"
          value={shiftF}
          onChange={(o) => {
            if (o) setShiftF(o.value as ShiftChoice);
          }}
          options={shiftChoiceOptions(t)}
        />
        {/* Vacancy is its own control now that the shift no longer removes
              units: the two read together as one sentence — "the morning
              shift, only the units nobody is on". */}
        <AsyncSelect
          ariaLabel={t.faCrewVacantAll}
          wrapperClassName="min-w-[150px] flex-1"
          className="h-10"
          value={vacantF}
          onChange={(o) => {
            if (o) setVacantF(o.value);
          }}
          options={[
            { value: "all", label: t.faCrewVacantAll },
            { value: "vacant", label: t.faCrewVacantOnly },
          ]}
        />
        <CheckFilter
          className="min-w-[150px] flex-1"
          label={t.faSkillFilter}
          options={skills.map((code) => ({ value: code, label: code }))}
          value={skillF}
          onChange={setSkillF}
        />
        {/* The two long lists — every department, every formation — are
            searchable; scrolling a native list for one of forty was the
            complaint. The short ones above stay native selects. */}
        {depts.length ? (
          <AsyncSelect
            ariaLabel={t.faDeptAll}
            wrapperClassName="min-w-[150px] flex-1"
            value={deptF}
            onChange={(option) => option && setDeptF(option.value)}
            searchPlaceholder={t.faSkillSearch}
            emptyText={t.faSkillNoMatch}
            options={[
              { value: "all", label: t.faDeptAll },
              ...depts.map((d) => ({ value: d, label: d })),
            ]}
          />
        ) : null}
        {fleets.length ? (
          <AsyncSelect
            ariaLabel={t.faFleetAll}
            wrapperClassName="min-w-[150px] flex-1"
            value={fleetF}
            onChange={(option) => option && setFleetF(option.value)}
            searchPlaceholder={t.faSkillSearch}
            emptyText={t.faSkillNoMatch}
            options={[
              { value: "all", label: t.faFleetAll },
              ...fleets.map((f) => ({ value: f, label: fleetLabel(t, f) })),
            ]}
          />
        ) : null}
        <SearchInput
          className="min-w-[220px] flex-[2]"
          placeholder={t.faCrewSearch}
          aria-label={t.faCrewSearch}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      {/* The date is stated because the roster column changes at midnight: a
          tab left open overnight would otherwise present yesterday's crew as
          today's, with nothing on screen to give it away. */}
      <p className="mb-4 text-xs text-(--text-tertiary)">
        {t.faCrewSub}{" "}
        <b className="font-mono text-(--text-secondary)">
          {board?.date ?? "—"}
        </b>
        {idle ? (
          <>
            {" · "}
            <b className="text-(--color-danger-text)">{idle}</b> {t.faCrewIdle}
          </>
        ) : null}
      </p>
      {pg.rows.length ? (
        <div className="overflow-x-auto">
          <Table className="min-w-[980px]">
            <TableHeader>
              <tr>
                <TableHead>{t.faCrewThOp}</TableHead>
                <TableHead>{t.faCrewThDept}</TableHead>
                <TableHead className="w-[280px]">{t.faSkillFilter}</TableHead>
                <TableHead>{t.faCrewThRoster}</TableHead>
                <TableHead>{t.faCrewThFleet}</TableHead>
                <TableHead>{t.faCrewThUnit}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {pg.rows.map((r) => (
                <UnitRows
                  key={r.key}
                  t={t}
                  row={r}
                  shift={shiftF}
                  onLocate={onLocate}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="text-sm text-(--text-tertiary)">
          {all.length ? t.faNoMatch : t.faCrewEmpty}
        </p>
      )}
      <PanelFoot>
        <FootSum>
          {t.attSumA} <b>{pg.range}</b> {t.attSumB} <b>{pg.total}</b>{" "}
          {t.faCrewSumB}
        </FootSum>
        <Pagination
          page={pg.page}
          pageCount={pg.pageCount}
          onPage={pg.setPage}
          per={pg.per}
          perOptions={["25", "50", "100"]}
          onPer={pg.setPer}
        />
      </PanelFoot>
    </Panel>
  );
}

/**
 * One row — as one `<tr>` per operator, with the unit's own cells merged
 * across them.
 *
 * `rowSpan` rather than two names stacked inside one cell: each operator has
 * to line up with his own department, permits and roster code, and stacked
 * text in four separate cells drifts out of line the moment one name wraps. A
 * unit nobody is paired to still renders its row — that is the whole point of
 * the unit being the row.
 */
function UnitRows({
  t,
  row,
  shift,
  onLocate,
}: {
  t: Dict;
  row: CrewRow;
  shift: ShiftChoice;
  onLocate?: (unitCode: string) => void;
}) {
  const lines = Math.max(1, row.crew.length);
  const fleetKey = fleetKeyOf(row);
  const unitCells = (
    <>
      <TableCell rowSpan={lines} className="whitespace-nowrap">
        {/* Never a dash for a unit: "no fleet" and "fleet support" are both
            settings somebody chose, and reading them as an absence hides that
            the fleet setting has an answer for this machine. */}
        {fleetKey ? (
          <b
            className={row.fleetLeader ? "font-mono" : "text-xs font-semibold"}
          >
            {fleetLabel(t, fleetKey)}
          </b>
        ) : (
          <Dash />
        )}
        {row.area ? (
          <span className="block text-xs text-(--text-tertiary)">
            {row.area}
          </span>
        ) : null}
      </TableCell>
      <TableCell rowSpan={lines} className="whitespace-nowrap">
        {row.unitCode ? (
          <>
            {/* A link to the unit's card: this table is where somebody finds
                the unit, the board is where its operator is changed. */}
            {onLocate ? (
              <button
                type="button"
                title={t.faLocate}
                onClick={() => onLocate(row.unitCode!)}
                className="cursor-pointer font-mono font-bold text-(--color-primary-bright) underline-offset-2 hover:underline"
              >
                {row.unitCode}
              </button>
            ) : (
              <b className="font-mono">{row.unitCode}</b>
            )}
            {/* The unit is crewed, but nobody on it works the chosen shift —
                the same rule the board's card applies (`vacantOn`). */}
            {vacant(row, shift) ? (
              <Badge variant="danger" className="ml-2">
                {t.faCrewVacant}
              </Badge>
            ) : null}
            {/* Said out loud rather than left as the absence of the badge
                above: without it a broken or unformed machine with its whole
                crew on leave reads as quietly fine. */}
            {row.active === false ? (
              <Badge
                variant="neutral"
                className="ml-2"
                title={t.faUnitInactiveHint}
              >
                {t.faUnitInactive}
              </Badge>
            ) : null}
            {row.inAllocation ? null : (
              <Badge
                variant="neutral"
                className="ml-2"
                title={t.faCrewOutsideHint}
              >
                {t.faCrewOutside}
              </Badge>
            )}
          </>
        ) : (
          <Badge variant="neutral">{t.faCrewSpare}</Badge>
        )}
      </TableCell>
    </>
  );

  if (!row.crew.length)
    return (
      <TableRow>
        <TableCell colSpan={4} className="text-(--text-tertiary)">
          {t.faCrewNoCrew}
        </TableCell>
        {unitCells}
      </TableRow>
    );

  return (
    <>
      {row.crew.map((c, i) => (
        <TableRow key={c.nik}>
          <TableCell>
            <b
              className="block truncate text-[13px] font-semibold"
              title={c.name}
            >
              {c.name}
            </b>
            <span className="block font-mono text-xs text-(--text-tertiary)">
              {c.nik}
            </span>
          </TableCell>
          {/* The department is a column rather than a badge beside the name:
              it is one of the things this table is filtered by, and a filtered
              column reads down the page. */}
          <TableCell>
            <span
              className="block max-w-[190px] truncate text-xs"
              title={c.departmentName}
            >
              {c.departmentName}
            </span>
          </TableCell>
          <TableCell>
            {c.skills.length ? (
              <span
                className="flex max-w-[280px] flex-wrap gap-1"
                title={c.skills.join(" · ")}
              >
                {c.skills.map((code) => (
                  <span
                    key={code}
                    className="rounded-chip border border-(--badge-info-border) bg-(--badge-info-fill) px-1.5 py-px font-mono text-[10px] leading-4 font-semibold text-(--color-primary-bright)"
                  >
                    {code}
                  </span>
                ))}
              </span>
            ) : (
              <Dash />
            )}
          </TableCell>
          <TableCell>
            <RosterBadge t={t} code={c.rosterCode} />
            {c.standby ? (
              <Badge
                variant="warning"
                className="ml-1.5"
                title={t.faOpStandbyHint}
              >
                {t.faOpStandby}
              </Badge>
            ) : null}
          </TableCell>
          {i === 0 ? unitCells : null}
        </TableRow>
      ))}
    </>
  );
}
