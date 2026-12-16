"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";

import type { RosterCode, ShiftKind } from "@universe/contracts";

import { api, errorMessage } from "@/lib/api";
import { fmt, shiftKindLabel, useI18n } from "@/lib/i18n";
import {
  planBoardKey,
  planBoardQueryOptions,
  planCandidatesKey,
  planCandidatesQueryOptions,
  planHistoryKey,
  type PlanBoard,
} from "@/lib/queries/fleet-allocation";
import { siteClock } from "@/lib/site-clock";
import { useNavigation } from "@/lib/use-navigation";
import { cn } from "@/lib/utils";
import { AsyncSelect } from "@/components/ui/async-select";
import { Avatar, initialsOf } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckboxList } from "@/components/ui/checkbox-list";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Pagination } from "@/components/ui/pagination";
import {
  FootSum,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarGroup,
  ToolbarTitle,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Segmented, SegmentedButton } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";

import { FTW_CAT_BADGE, ftwCatOf } from "../fit-to-work-shared";
import { inDialogView, simperBadges, type DialogView } from "./alloc-dialog";
import { checkboxListCopy } from "./checkbox-list-copy";
import { CrewTable, RosterBadge } from "./crew-table";
import {
  ACTUAL_UNITS,
  CANDIDATES,
  deptAbbrev,
  FLEET_OPTIONS,
  ftwBadge,
  shiftClash,
  shiftNow,
  SPARE_INIT,
  stBadge,
  vacantOn,
  type BoardUnit,
  type Candidate,
  type ShiftChoice,
  type Slot,
  type SpareRow,
} from "./data";
import { PlanDefaultBar } from "./plan-default-bar";
import { PlanHistoryDrawer } from "./plan-history";
import {
  matchesStatus,
  statusCounts,
  type StatusFilter,
  type UnitFacts,
} from "./status-filter";

const FA_PLAN_MAX_OPS = 2;

/**
 * The no-fleet entry's value in the formation filter.
 *
 * Not a fleet id, because it is not a fleet — it is every active unit that
 * belongs to no formation. On PLAN it is a real destination: a standing
 * pairing is a fact about a person and a machine whether or not that machine
 * is in a formation today. On ACTUAL there is nothing behind it, because the
 * engine allocates formations only, so the option is not offered there.
 */
const NO_FLEET = "no-fleet";
/**
 * Crewed without a formation — the entry Fleet Setting calls Fleet support.
 *
 * Its own option because "no fleet" was two answers in one: a dozer somebody
 * has to crew, and a forklift nobody does. This board carries the whole active
 * register, so both were sitting in the same list.
 */
const SUPPORT = "support";
/**
 * Every formation at once — and support, which is one of them.
 *
 * Added on 2026-09-04 at the owner's request: the board deliberately showed
 * one formation at a time, which answers "how is fleet X crewed" but never
 * "which units are still without an operator" — the question the unallocated
 * filter is actually asked, and one that cannot be answered eleven formations
 * at a time.
 *
 * It is the union of the options *below* it, not literally every unit on the
 * board (owner, 2026-09-04). A unit Fleet Setting left out of every formation
 * has an entry of its own, and somebody asking for all the fleets is not
 * asking for the units that are in none — those do not take part in allocation
 * at all, and on this yard they outnumber the ones that do.
 */
const ALL_FLEETS = "all";

/**
 * Whether a unit belongs to whatever the formation filter currently names.
 *
 * `noFleetOffered` is what makes "all" safe to narrow: it excludes the
 * formationless only where they have an option of their own to be found under.
 * Where that option is not offered, "all" still means all, so no unit on the
 * board is left unreachable by every choice in the list.
 */
const inSelectedFleet = (
  unit: { fleet: { id: string } | null; fleetSupport?: boolean },
  active: string,
  noFleetOffered: boolean
) => {
  if (active === ALL_FLEETS)
    return !noFleetOffered || !!unit.fleet || !!unit.fleetSupport;
  if (active === SUPPORT) return !unit.fleet && !!unit.fleetSupport;
  /* A unit on this board with no formation *is* the no-fleet entry — the whole
     active register is here on PLAN, and "no fleet" is a place rather than a
     residual, because Fleet Setting decides it. Support units left it on
     2026-09-04, when they got an entry of their own. */
  if (active === NO_FLEET) return !unit.fleet && !unit.fleetSupport;
  return unit.fleet?.id === active;
};

/**
 * How many SIMPER codes a spare card shows before it gives up and counts.
 *
 * Six, because most of the register sits at or below it — the two big clusters
 * are two codes and six — while the tail runs to twenty-three, and one card
 * carrying twenty-three badges is several times the height of the cards beside
 * it. The full list is on the card's tooltip, and the filter above is the way
 * to ask about a code that is not shown. The PLAN operator dialog caps a row's
 * codes at the same count, for the same reason.
 */
const SPARE_SKILL_BADGES = 6;

type Filter = StatusFilter;
type Kind = "bd" | "none" | "warn" | "dt" | "ok";

/** A dialog row — the static candidate shape plus what the server adds in
 * plan mode: the pair-shift flag, the reasons, and the shift-now readings. */
type DialogRow = Candidate & {
  standby?: boolean;
  sameShift?: boolean;
  deptOk?: boolean;
  skillOk?: boolean;
  expired?: boolean;
  /** Every SIMPER code held. Plan mode only. */
  simperCodes?: string[];
  /** The roster code on the shift's date. Plan mode only. */
  rosterCode?: RosterCode | null;
  /** Rostered to the shift running now. Plan mode only. */
  onShift?: boolean;
  /** The FTW category on the shift's date; null is BELUM. Plan mode only. */
  ftwCategory?: string | null;
};

/** The shift the PLAN dialog is staffing; null when the timeline cannot say. */
type DialogShift = { date: string; shift: ShiftKind } | null;

/* ---------- Dialog alokasi operator ---------- */
function AllocDialog({
  unit,
  mode,
  rows: allRows,
  shift,
  onClose,
  onAssign,
}: {
  unit: BoardUnit | null;
  mode: "plan" | "actual";
  rows: DialogRow[];
  shift: DialogShift;
  onClose: () => void;
  onAssign: (nik: string, name: string) => void;
}) {
  const { t } = useI18n();
  const [sel, setSel] = React.useState<DialogRow | null>(null);
  const [q, setQ] = React.useState("");
  const [view, setView] = React.useState<DialogView>("eligible");

  // Only PLAN knows the shift; ACTUAL's rows filter on eligibility as before.
  const shiftKnown = mode === "plan" && shift !== null;
  const needle = q.trim().toLowerCase();
  const rows = allRows.filter((c) => {
    if (!inDialogView(c, view, shiftKnown)) return false;
    if (!needle) return true;
    return (
      c.name.toLowerCase().includes(needle) ||
      c.nik.toLowerCase().includes(needle)
    );
  });
  const eligibleN = allRows.filter((c) =>
    inDialogView(c, "eligible", shiftKnown)
  ).length;

  return (
    <Dialog
      open={!!unit}
      onClose={onClose}
      labelledBy="fa-t"
      className="w-[min(560px,100%)]"
    >
      <DialogIcon variant="info">
        <UserPlus />
      </DialogIcon>
      <DialogTitle id="fa-t">
        {t.faAssignT} {unit?.code}
      </DialogTitle>
      <DialogBody>
        {t.faDlgB} <b>{eligibleN}</b> {t.faEligibleN}.
        {mode === "plan" ? (
          <span className="mt-1 block text-xs text-(--text-tertiary)">
            {shift
              ? fmt(t.faDlgShift, {
                  shift: shiftKindLabel(t, shift.shift),
                  date: shift.date,
                })
              : t.faDlgNoShift}
          </span>
        ) : null}
      </DialogBody>
      <div className="mt-4 flex items-center gap-2">
        <SearchInput
          className="min-w-0 flex-1"
          placeholder={t.searchOp}
          aria-label={t.searchOp}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Segmented role="group" aria-label={t.thStatus}>
          <SegmentedButton
            type="button"
            active={view === "eligible"}
            onClick={() => setView("eligible")}
          >
            {t.faFilterEligible}
          </SegmentedButton>
          <SegmentedButton
            type="button"
            active={view === "all"}
            onClick={() => setView("all")}
          >
            {t.segAll}
          </SegmentedButton>
        </Segmented>
      </div>
      <div className="mt-3 flex max-h-[46vh] min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
        {rows.map((c) => {
          const blocked = !c.eligible;
          /* PLAN names the codes themselves as badges (owner, 2026-10-29);
             ACTUAL's static rows still carry only the permit type. */
          const notes: string[] =
            mode === "plan"
              ? []
              : [c.simperJenis ? `SIMPER ${c.simperJenis}` : t.faKompNone];
          if (c.busyAt) notes.push(`${t.faBusy} (${c.busyAt})`);
          if (c.here) notes.push(t.faBusyHere);
          if (c.sameShift) notes.push(t.faSameShift);
          // The explicit mismatches, so "disabled" always says why.
          if (c.deptOk === false) notes.push(t.faDeptMismatch);
          if (c.skillOk === false) notes.push(t.faSkillMismatch);
          if (c.expired) notes.push(t.faSimperExpired);
          const sub = notes.join(" · ");
          const ftw = mode === "actual" && c.ftw ? ftwBadge[c.ftw] : null;
          const codes =
            mode === "plan"
              ? simperBadges(
                  c.simperCodes ?? [],
                  unit?.simperCode,
                  SPARE_SKILL_BADGES
                )
              : null;
          const ftwCat =
            mode === "plan" ? ftwCatOf(c.ftwCategory ?? null) : null;
          return (
            <div
              key={c.nik}
              role="button"
              aria-disabled={blocked || undefined}
              onClick={() => {
                if (!blocked) setSel(c);
              }}
              className={cn(
                "flex items-center gap-3 rounded-icon border border-transparent px-3 py-2",
                blocked
                  ? "cursor-not-allowed opacity-55"
                  : "cursor-pointer hover:bg-(--fill-hover)",
                sel?.nik === c.nik &&
                  "border-[rgba(0,212,255,.4)] bg-[rgba(0,212,255,.1)]"
              )}
            >
              <Avatar className="size-[30px] text-[11px]">
                {initialsOf(c.name)}
              </Avatar>
              <div className="min-w-0 flex-1">
                <b className="block truncate text-[13px] font-semibold">
                  {c.name}
                  <span className="ml-1.5 font-mono text-xs font-normal text-(--text-tertiary)">
                    {c.nik}
                  </span>
                </b>
                {codes ? (
                  <div
                    className="mt-1 flex flex-wrap gap-1"
                    title={(c.simperCodes ?? []).join(", ") || undefined}
                  >
                    {codes.shown.length ? (
                      codes.shown.map((code) => (
                        <Badge
                          key={code.name}
                          variant={code.match ? "info" : "neutral"}
                          className="px-2 py-px text-[11px]"
                        >
                          {code.name}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-xs text-(--text-tertiary)">
                        {t.faKompNone}
                      </span>
                    )}
                    {codes.more ? (
                      <Badge
                        variant="neutral"
                        className="px-2 py-px text-[11px]"
                        title={(c.simperCodes ?? []).join(", ")}
                        aria-label={(c.simperCodes ?? []).join(", ")}
                      >
                        +{codes.more}
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
                {sub ? (
                  <span className="mt-0.5 block text-xs text-(--text-tertiary)">
                    {sub}
                  </span>
                ) : null}
              </div>
              {c.departmentName ? (
                <Badge variant="accent" title={c.departmentName}>
                  {deptAbbrev(c.departmentName)}
                </Badge>
              ) : null}
              {c.standby ? (
                <Badge variant="warning" title={t.faOpStandbyHint}>
                  {t.faOpStandby}
                </Badge>
              ) : null}
              {c.complement ? (
                <Badge variant="info" title={t.faComplement}>
                  {t.faComplement}
                </Badge>
              ) : null}
              {ftw ? (
                <Badge variant={ftw.variant} dot>
                  {t[ftw.labelKey]}
                </Badge>
              ) : null}
              {ftwCat ? (
                // Held together and never shrunk: the name column gives way.
                <div className="flex flex-none items-center gap-1.5">
                  <RosterBadge t={t} code={c.rosterCode} />
                  <Badge variant={FTW_CAT_BADGE[ftwCat]} dot>
                    {c.ftwCategory ?? t.faFtwBelum}
                  </Badge>
                </div>
              ) : null}
            </div>
          );
        })}
        {!rows.length ? (
          <p className="px-3 py-6 text-center text-sm text-(--text-tertiary)">
            {t.faNoMatch}
          </p>
        ) : null}
      </div>
      <DialogActions>
        <Button variant="ghost" onClick={onClose}>
          {t.btnCancel}
        </Button>
        <Button
          disabled={!sel}
          onClick={() => {
            if (sel) onAssign(sel.nik, sel.name);
          }}
        >
          {t.faAssign}
          {sel ? ` — ${sel.name.split(/\s+/).slice(0, 2).join(" ")}` : ""}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Server board units, in the shape the cards render. */
function toBoardUnits(board: PlanBoard | undefined): BoardUnit[] {
  return (board?.units ?? []).map((u) => ({
    code: u.code,
    brand: u.brandName,
    status: u.status,
    simperCode: u.simperCodeName,
    requiresFtw: u.requiresFtw,
    departmentName: u.departmentName,
    fleet: u.fleet ? { id: u.fleet.id, digger: u.fleet.leaderCode } : null,
    fleetSupport: u.fleetSupport,
    active: u.active,
    slots: u.slots.map((s) => ({
      nik: s.nik,
      name: s.name,
      rosterCode: s.rosterCode as Slot["rosterCode"],
      standby: s.standby,
      ...(s.simperTypeName ? { simperJenis: s.simperTypeName } : {}),
    })),
  }));
}

/* ---------- Papan kartu unit (PLAN live / detail ACTUAL statis) ---------- */
export function AllocBoard({
  mode,
  canManage,
  generatedAt,
  createdAt,
}: {
  mode: "plan" | "actual";
  canManage: boolean;
  /** header ACTUAL — jejak waktu dokumen */
  generatedAt?: string | null;
  createdAt?: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nav = useNavigation();

  // PLAN reads the server; ACTUAL stays the static port until its own
  // change lands the generation engine.
  const planQ = useQuery({
    ...planBoardQueryOptions(),
    enabled: mode === "plan",
  });
  const [localUnits, setLocalUnits] = React.useState<BoardUnit[]>(() =>
    mode === "plan"
      ? []
      : ACTUAL_UNITS.map((u) => ({ ...u, slots: [...u.slots] }))
  );
  const units = React.useMemo(
    () => (mode === "plan" ? toBoardUnits(planQ.data) : localUnits),
    [mode, planQ.data, localUnits]
  );

  const spare: SpareRow[] = React.useMemo(
    () =>
      mode === "plan"
        ? (planQ.data?.spares ?? []).map((s) => ({
            nik: s.nik,
            name: s.name,
            departmentName: s.departmentName,
            skills: s.skills,
          }))
        : SPARE_INIT,
    [mode, planQ.data]
  );
  /* Each formation carries its work area. The cards no longer do: an area is
     one fact about a fleet, and repeating it on all sixty of its units said it
     sixty times without saying anything the sixty-first did not. */
  const fleetOptions = React.useMemo(
    () =>
      mode === "plan"
        ? (planQ.data?.fleets ?? []).map((f) => ({
            id: f.id,
            digger: f.leaderCode,
            area: f.area,
          }))
        : FLEET_OPTIONS,
    [mode, planQ.data]
  );

  const [spareQ, setSpareQ] = React.useState("");
  const [spareDeptF, setSpareDeptF] = React.useState("all");
  /* SIMPER codes are a *set*, not a single choice: an operator holds several,
     and someone browsing the pool is asking "who can drive this", which more
     than one code can answer. Empty means no restriction. */
  const [spareSkillF, setSpareSkillF] = React.useState<string[]>([]);
  const [sparePage, setSparePage] = React.useState(1);
  const [sparePer, setSparePer] = React.useState("12");
  const [filter, setFilter] = React.useState<Filter>("all");
  /* Empty until someone chooses, rather than a fleet id nobody picked. The
     board always shows exactly one formation now — there is no "all" to fall
     back to — so the choice is *derived* below instead of guessed at here,
     which also survives the formation list arriving after the first render. */
  const [fleetF, setFleetF] = React.useState("");
  const [q, setQ] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [per, setPer] = React.useState("6");
  const [allocFor, setAllocFor] = React.useState<BoardUnit | null>(null);
  const [historyFor, setHistoryFor] = React.useState<BoardUnit | null>(null);
  /* One shift for the cards and the crew table under them — the table's
     control and the board's drive the same value, so a unit cannot read
     vacant in one and crewed in the other. */
  const [shiftF, setShiftF] = React.useState<ShiftChoice>(shiftNow);
  const boardTopRef = React.useRef<HTMLDivElement>(null);

  /**
   * The formation actually on screen.
   *
   * Derived rather than stored, so nothing has to run after the fleet list
   * arrives: until the operator picks something — and if their pick stops
   * existing, as it does when a fleet is disbanded — the board falls back to
   * the first formation Fleet Setting offers, and to the no-fleet entry when
   * there are no formations at all.
   */
  const noFleetOffered = mode === "plan";
  /* Only when the site actually has support units — an option that filters to
     nothing is a question with no answer behind it. */
  const supportOffered = noFleetOffered && units.some((u) => u.fleetSupport);
  const activeFleet =
    fleetF === ALL_FLEETS ||
    (noFleetOffered && fleetF === NO_FLEET) ||
    (supportOffered && fleetF === SUPPORT) ||
    fleetOptions.some((f) => f.id === fleetF)
      ? fleetF
      : (fleetOptions[0]?.id ?? (noFleetOffered ? NO_FLEET : ""));

  const canEdit = mode === "plan" && canManage;
  /* intervensi manual terbatas: pasca-generate, slot kosong saja */
  const canIntervene = mode === "actual" && canManage && !!generatedAt;

  const invalidatePlan = (unitCode: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: planBoardKey }),
      queryClient.invalidateQueries({
        queryKey: planCandidatesKey(unitCode),
      }),
      queryClient.invalidateQueries({ queryKey: planHistoryKey(unitCode) }),
    ]);

  const assignM = useMutation({
    mutationFn: async (input: {
      unitCode: string;
      nik: string;
      name: string;
    }) => {
      const result = await api.v1["fleet-allocation"].plan.slots.post({
        unitCode: input.unitCode,
        nik: input.nik,
      });
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (_d, input) => {
      await invalidatePlan(input.unitCode);
      pushToast("success", `${input.name} → ${input.unitCode}`, t.faToastDoD);
      setAllocFor(null);
    },
    onError: (error) =>
      pushToast("error", t.faAssign, errorMessage(error, t.loginErr)),
  });

  const releaseM = useMutation({
    mutationFn: async (input: {
      unitCode: string;
      nik: string;
      name: string;
    }) => {
      const { error } = await api.v1["fleet-allocation"].plan
        .slots({ unitCode: input.unitCode })({ nik: input.nik })
        .delete();
      if (error) throw error;
    },
    onSuccess: async (_d, input) => {
      await invalidatePlan(input.unitCode);
      pushToast(
        "info",
        `${input.name} ${t.faToastRelT} ${input.unitCode}`,
        t.faToastRelD
      );
    },
    onError: (error) =>
      pushToast("error", t.faRelease, errorMessage(error, t.loginErr)),
  });

  // The dialog's candidates: served per unit in plan mode, static in actual.
  const candidatesQ = useQuery({
    ...planCandidatesQueryOptions(allocFor?.code ?? ""),
    enabled: mode === "plan" && !!allocFor,
  });
  const dialogRows: DialogRow[] = React.useMemo(() => {
    if (mode !== "plan") return CANDIDATES;
    return (candidatesQ.data?.candidates ?? []).map((c) => ({
      nik: c.nik,
      name: c.name,
      ...(c.simperTypeName ? { simperJenis: c.simperTypeName } : {}),
      departmentName: c.departmentName,
      eligible: c.eligible,
      ...(c.busyAt ? { busyAt: c.busyAt } : {}),
      ...(c.rosterShift
        ? {
            rosterShift: (c.rosterShift === "day" ? "pagi" : "malam") as
              "pagi" | "malam",
          }
        : {}),
      sameShift: c.sameShift,
      standby: c.standby,
      deptOk: c.deptOk,
      skillOk: c.skillOk,
      expired: c.expired,
      simperCodes: c.simperCodes,
      rosterCode: c.rosterCode as RosterCode | null,
      onShift: c.onShift,
      ftwCategory: c.ftwCategory,
    }));
  }, [mode, candidatesQ.data]);

  function kindOf(u: BoardUnit): Kind {
    if (mode === "plan") return u.slots.length ? "ok" : "none";
    if (u.status === "breakdown") return "bd";
    if (u.downtime) return "dt";
    const s = u.slots[0];
    if (!s) return "none";
    if (s.gugur) return "warn";
    return "ok";
  }

  /** PLAN only — ACTUAL cards carry their own outcome instead. */
  const isVacant = (u: BoardUnit) =>
    mode === "plan" && vacantOn({ ...u, crew: u.slots }, shiftF);

  const needle = q.trim().toLowerCase();
  /* A search spans every fleet. Somebody typing "DT4014" is asking where that
     machine is, and a board that answered "nowhere" because the unit sits in
     a formation other than the one on screen sent them hunting through the
     fleet list one entry at a time. */
  const searching = needle.length > 0;
  function factsOf(u: BoardUnit): UnitFacts {
    const kind = kindOf(u);
    return {
      allocated: u.slots.length > 0,
      vacant: isVacant(u),
      clash: shiftClash(u.slots, shiftF) !== null,
      issue: kind === "bd" || kind === "dt" || kind === "warn",
    };
  }
  /* Everything the formation and the search let through, before the status
     filter: what the segments count over, so each segment's number is the
     number of cards its click leaves on screen. */
  const inView = units
    .filter((u) => {
      if (!searching && !inSelectedFleet(u, activeFleet, noFleetOffered))
        return false;
      if (!needle) return true;
      return (
        u.code.toLowerCase().includes(needle) ||
        u.slots.some((s) => s.name.toLowerCase().includes(needle))
      );
    })
    .map((u) => ({ unit: u, facts: factsOf(u) }));
  const allFiltered = inView
    .filter((v) => matchesStatus(filter, v.facts))
    .map((v) => v.unit);
  const statusFilters: [Filter, string][] = [
    ["all", t.segAll],
    ["unalloc", t.faFUnalloc],
    ["alloc", t.faFAlloc],
    ...(mode === "plan"
      ? ([
          ["vacant", t.faCrewVacant],
          /* Two holders on one shift today: the second to tap becomes a
             spare (owner, 2026-10-11). */
          ["clash", t.faClash],
        ] as [Filter, string][])
      : []),
    ["issue", t.faFIssue],
  ];
  const segmentCounts = statusCounts(
    inView.map((v) => v.facts),
    statusFilters.map(([f]) => f)
  );
  const perN = Number(per);
  const filtered = allFiltered.length;
  const pageCount = Math.max(1, Math.ceil(filtered / perN));
  const cur = Math.min(page, pageCount);
  const cards = allFiltered.slice((cur - 1) * perN, cur * perN);
  const range = filtered
    ? `${(cur - 1) * perN + 1}–${(cur - 1) * perN + cards.length}`
    : "0";

  /* Counted over the selected formation, not over `units`: PLAN now carries
     the whole active register, and a total of 447 beside a screen showing one
     eight-unit fleet describes nothing anybody is looking at. `q` and the
     status filter are deliberately not applied — the summary is about the
     formation, not about the search. */
  const inSelection = units.filter((u) =>
    inSelectedFleet(u, activeFleet, noFleetOffered)
  );
  const summary = {
    allocated: inSelection.filter((u) => u.slots.length).length,
    total: inSelection.length,
    downtime: inSelection.filter((u) => u.downtime).length,
  };

  /** Null while every fleet is on screen — there is no single area to name. */
  /** Null on the no-fleet entry: it belongs to no formation and so to no area. */
  const selectedArea =
    fleetOptions.find((f) => f.id === activeFleet)?.area ?? null;

  function assign(unit: BoardUnit, nik: string, name: string) {
    if (mode === "plan") {
      assignM.mutate({ unitCode: unit.code, nik, name });
      return;
    }
    // ACTUAL: intervensi manual, masih statis sampai engine-nya ada.
    setLocalUnits((prev) =>
      prev.map((u) =>
        u.code === unit.code && u.slots.length < FA_PLAN_MAX_OPS
          ? {
              ...u,
              slots: [
                ...u.slots,
                {
                  nik,
                  name,
                  simperJenis: "BII",
                  via: "manual" as const,
                  ftw: "fit" as const,
                },
              ],
            }
          : u
      )
    );
    setAllocFor(null);
    pushToast(
      "success",
      t.faIntToastT,
      `${name} → ${unit.code}. ${t.faIntToastD}`
    );
  }

  function releasePlan(unit: BoardUnit, nik: string, name: string) {
    releaseM.mutate({ unitCode: unit.code, nik, name });
  }

  /** From the crew table: bring this unit's card up, whatever fleet it is in. */
  function locate(unitCode: string) {
    setQ(unitCode);
    setFilter("all");
    setPage(1);
    boardTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Every card on screen shares one formation unless the view spans several. */
  const showFleetOnCard = searching || activeFleet === ALL_FLEETS;
  const fleetOfCard = (u: BoardUnit) =>
    u.fleet
      ? fmt(t.cmFleetCode, { code: u.fleet.digger })
      : u.fleetSupport
        ? t.faSupport
        : t.faCrewNoFleet;

  /** The departments the spare pool spans — the filter offers what exists. */
  const spareDepts = React.useMemo(
    () =>
      [
        ...new Set(spare.map((s) => s.departmentName).filter(Boolean)),
      ].sort() as string[],
    [spare]
  );

  /** The SIMPER codes the pool actually holds — offering more would be lying. */
  const spareSkills = React.useMemo(
    () => [...new Set(spare.flatMap((s) => s.skills ?? []))].sort(),
    [spare]
  );

  const spareNeedle = spareQ.trim().toLowerCase();
  const spareShown = spare.filter((s) => {
    if (spareDeptF !== "all" && s.departmentName !== spareDeptF) return false;
    /* Any, not all: a unit asks for one code, so an operator holding any of
       the ticked ones is a candidate. Requiring all of them would answer a
       question nobody is asking. */
    if (
      spareSkillF.length &&
      !spareSkillF.some((code) => s.skills?.includes(code))
    )
      return false;
    if (!spareNeedle) return true;
    return (
      s.name.toLowerCase().includes(spareNeedle) ||
      s.nik.toLowerCase().includes(spareNeedle)
    );
  });

  /* Paged, because the pool is the whole allocatable workforce minus whoever
     is paired — hundreds of cards on a screen whose subject is the units
     above it. Clamped during render so a filter that shortens the list cannot
     leave the view on a page that no longer exists. */
  const sparePerN = Number(sparePer);
  const sparePageCount = Math.max(1, Math.ceil(spareShown.length / sparePerN));
  const spareCur = Math.min(sparePage, sparePageCount);
  const sparePageRows = spareShown.slice(
    (spareCur - 1) * sparePerN,
    spareCur * sparePerN
  );
  const spareRange = spareShown.length
    ? `${(spareCur - 1) * sparePerN + 1}–${(spareCur - 1) * sparePerN + sparePageRows.length}`
    : "0";

  return (
    <>
      {/* The board's reading first, as a figure rather than a sentence: how
          many of the formation's units are covered is the number someone
          opens this page for, so it gets the size and the left edge. What
          changes the plan itself (import, the saved default, Reset) sits on
          the right of the same band, away from the controls that only change
          the view. */}
      <div
        ref={boardTopRef}
        className="flex scroll-mt-6 flex-wrap items-end justify-between gap-x-6 gap-y-3"
      >
        <div className="min-w-0">
          <p className="text-sm text-(--text-secondary)">
            <b className="text-[32px] leading-none font-bold text-(--text-primary) tabular-nums">
              {summary.allocated}
            </b>{" "}
            {t.faAllocOf}{" "}
            <b className="text-xl leading-none font-semibold text-(--text-primary) tabular-nums">
              {summary.total}
            </b>{" "}
            {t.faAllocUnits}
            {/* Once a formation is chosen every card on screen shares its
                area, so it is stated once, here, instead of on each of them. */}
            {selectedArea ? (
              <>
                {" · "}
                <b className="font-semibold text-(--text-primary)">
                  {selectedArea}
                </b>
              </>
            ) : null}
          </p>
          <p className="mt-2 text-xs text-(--text-tertiary)">
            {mode === "plan" ? (
              <>
                {t.faPlanHint}
                {searching ? <> · {t.faSearchAllFleets}</> : null}
              </>
            ) : (
              <>
                {t.faCreatedAt}{" "}
                <b className="font-mono font-semibold text-(--text-primary)">
                  {createdAt ?? "—"}
                </b>
                {generatedAt ? (
                  <>
                    {" · "}
                    <b className="font-semibold text-(--color-danger-text)">
                      {summary.downtime}
                    </b>{" "}
                    {t.faDowntime.toLowerCase()} · {t.faGenAt}{" "}
                    <b className="font-mono font-semibold text-(--text-primary)">
                      {generatedAt}
                    </b>
                  </>
                ) : (
                  <> · {t.faNotGenYet}</>
                )}
              </>
            )}
          </p>
        </div>
        {mode === "plan" ? <PlanDefaultBar canManage={canEdit} /> : null}
      </div>

      {/* The view controls, together: which units (status, formation, shift)
          on the left, the search that narrows them on the right. None of them
          changes the plan, so none of them sits beside the buttons that do. */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-(--divider) pt-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Segmented role="group" aria-label={t.faFilterAria}>
            {statusFilters.map(([f, label]) => (
              <SegmentedButton
                key={f}
                active={filter === f}
                onClick={() => {
                  setFilter(f);
                  setPage(1);
                }}
              >
                {label}
                {/* Lighter than the label, in its colour: the word says
                    which list, the number says how long it is. */}
                <span className="ml-1.5 font-normal tabular-nums">
                  {segmentCounts[f]}
                </span>
              </SegmentedButton>
            ))}
          </Segmented>
          {/* What Fleet Setting holds: its formations, its support entry, its
              no-fleet entry — and, at the top, every formation at once. Each
              option is something someone configured, so choosing one names a
              decision rather than a leftover; "all" names all of those
              decisions and, deliberately, not the units left out of them. */}
          {/* Searchable: a yard with a dozen formations is a list somebody
              scrolled for the one they wanted. The area rides on the option,
              and a search matches it too — "Disposal" finds its fleet. */}
          <AsyncSelect
            ariaLabel={t.faFleetFilter}
            wrapperClassName="w-[300px] max-w-full"
            value={activeFleet}
            onChange={(option) => {
              if (!option) return;
              setFleetF(option.value);
              setPage(1);
            }}
            searchPlaceholder={t.faSkillSearch}
            emptyText={t.faSkillNoMatch}
            options={[
              { value: ALL_FLEETS, label: t.faFleetAll },
              ...fleetOptions.map((f) => ({
                value: f.id,
                label: fmt(t.faFleetArea, { code: f.digger, area: f.area }),
              })),
              /* PLAN only: on ACTUAL the board carries its own groups, and the
                 filter is built from those instead. */
              ...(supportOffered
                ? [{ value: SUPPORT, label: t.faSupport }]
                : []),
              ...(noFleetOffered
                ? [{ value: NO_FLEET, label: t.faNoFleet }]
                : []),
            ]}
          />
          {/* The shift the vacancy is judged on — the same one the crew table
              uses, driven from either place. */}
          {mode === "plan" ? (
            <Select
              autoComplete="off"
              aria-label={t.faCrewShiftAll}
              wrapperClassName="w-auto"
              className="h-10 w-auto pr-9"
              value={shiftF}
              onChange={(e) => setShiftF(e.target.value as ShiftChoice)}
            >
              <option value="all">{t.faCrewShiftAll}</option>
              <option value="day">{shiftKindLabel(t, "day")}</option>
              <option value="night">{shiftKindLabel(t, "night")}</option>
            </Select>
          ) : null}
        </div>
        <SearchInput
          className="w-55"
          placeholder={t.searchUnit}
          aria-label={t.searchUnit}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
        {cards.map((u) => {
          const kind = kindOf(u);
          const slot: Slot | undefined = u.slots[0];
          const st = stBadge[u.status];
          return (
            <div
              key={u.code}
              className={cn(
                "flex flex-col gap-4 rounded-card p-5 glass-card",
                (kind === "warn" || kind === "dt") &&
                  "border-[rgba(252,60,59,.45)] shadow-[0_0_20px_rgba(252,60,59,.18),0_20px_80px_rgba(0,0,0,.5)]"
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <b className="text-base font-bold">{u.code}</b>
                  <span className="mt-px block truncate text-xs text-(--text-tertiary)">
                    {u.brand}
                  </span>
                </div>
                <div className="flex flex-none flex-wrap justify-end gap-1.5">
                  {/* Out of service: the card is here only because the plan
                      still holds somebody on it. */}
                  {u.active === false ? (
                    <Badge variant="neutral" title={t.faUnitInactiveHint}>
                      {t.faUnitInactive}
                    </Badge>
                  ) : null}
                  {isVacant(u) ? (
                    <Badge variant="danger">{t.faCrewVacant}</Badge>
                  ) : null}
                  <Badge variant={st.variant} dot>
                    {t[st.label]}
                  </Badge>
                </div>
              </div>

              {/* What the machine demands of whoever is paired to it, in the
                  order it is checked: whose department owns it, what permit it
                  takes, and whether it needs a Fit To Work.

                  The formation is not among them (owner, 2026-08-31). It is how
                  the board is *narrowed*, not something read off one card — the
                  dropdown above already says which fleet is on screen, and
                  repeating it on every card in that fleet only crowded out the
                  three facts that differ between them. */}
              <div className="flex flex-wrap items-center gap-2">
                {showFleetOnCard ? (
                  <Badge variant="info">{fleetOfCard(u)}</Badge>
                ) : null}
                {/* Which department may operate it — GLOBAL means anyone. */}
                {u.departmentName ? (
                  <Badge variant="accent" title={u.departmentName}>
                    {deptAbbrev(u.departmentName)}
                  </Badge>
                ) : mode === "plan" ? (
                  <Badge variant="neutral">{t.faGlobalUnit}</Badge>
                ) : null}
                {u.simperCode ? (
                  <Badge variant="neutral">{u.simperCode}</Badge>
                ) : null}
                {u.requiresFtw ? (
                  <Badge variant="warning">{t.cmFtw}</Badge>
                ) : null}
              </div>

              {mode === "plan" ? (
                <div className="flex flex-col gap-2">
                  {u.slots.map((s) => (
                    <div
                      key={s.nik}
                      className="flex items-center gap-3 rounded-icon border border-(--divider) bg-(--fill-subtle) p-3"
                    >
                      <Avatar className="text-xs">{initialsOf(s.name)}</Avatar>
                      <div className="min-w-0 flex-1">
                        <b className="block truncate text-[13px] font-semibold">
                          {s.name}
                        </b>
                        <span className="font-mono text-xs text-(--text-tertiary)">
                          {s.nik}
                          {s.simperJenis ? ` · ${s.simperJenis}` : ""}
                        </span>
                      </div>
                      {/* Planned but never seated by the engine, so the card
                          says why its unit still reads empty. */}
                      {s.standby ? (
                        <Badge variant="warning" title={t.faOpStandbyHint}>
                          {t.faOpStandby}
                        </Badge>
                      ) : null}
                      {/* Today's roster, so whether this operator is on the
                          shift is read off the card rather than the table. */}
                      <RosterBadge t={t} code={s.rosterCode} />
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() => releasePlan(u, s.nik, s.name)}
                          className="cursor-pointer text-xs font-semibold text-(--text-tertiary) hover:text-(--color-danger-text)"
                        >
                          {t.faRelease}
                        </button>
                      ) : null}
                    </div>
                  ))}
                  {!u.slots.length ? (
                    <div className="flex min-h-[62px] items-center justify-center rounded-icon border border-dashed border-(--divider) bg-(--fill-subtle) p-3 text-[13px] text-(--text-tertiary)">
                      {t.faNoOp}
                    </div>
                  ) : null}
                </div>
              ) : kind === "bd" ? (
                <div>
                  <div className="flex min-h-[62px] items-center justify-center rounded-icon border border-dashed border-(--divider) bg-(--fill-subtle) p-3 text-[13px] text-(--text-tertiary)">
                    {t.faBdNoAlloc}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge variant="danger" dot>
                      {t.faBdFix}
                    </Badge>
                  </div>
                </div>
              ) : kind === "dt" ? (
                <div>
                  <div className="flex min-h-[62px] items-center justify-center rounded-icon border border-dashed border-[rgba(252,60,59,.45)] bg-(--fill-subtle) p-3 text-[13px] text-(--text-tertiary)">
                    {t.faNoOp}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge variant="danger" dot>
                      {t.faDowntime}
                    </Badge>
                  </div>
                </div>
              ) : slot ? (
                <div>
                  <div className="flex items-center gap-3 rounded-icon border border-(--divider) bg-(--fill-subtle) p-3">
                    <Avatar className="text-xs">{initialsOf(slot.name)}</Avatar>
                    <div className="min-w-0 flex-1">
                      <b className="block truncate text-[13px] font-semibold">
                        {slot.name}
                      </b>
                      <span className="font-mono text-xs text-(--text-tertiary)">
                        {slot.nik}
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge variant="info">
                      {slot.simperJenis
                        ? fmt(t.cmSimperValue, { name: slot.simperJenis })
                        : t.faKompNone}
                    </Badge>
                    {kind === "warn" ? (
                      <Badge
                        variant={slot.gugur === "cuti" ? "warning" : "danger"}
                        dot
                      >
                        {slot.gugur === "cuti"
                          ? t.faGugurCuti
                          : slot.gugur === "absen"
                            ? t.faGugurAbsen
                            : t.faGugurFtw}
                      </Badge>
                    ) : slot.via === "manual" ? (
                      <Badge variant="warning" dot>
                        {t.faIntervene}
                        {slot.at ? ` · ${siteClock(slot.at)}` : ""}
                      </Badge>
                    ) : slot.via === "spare" ? (
                      <Badge variant="warning" dot>
                        {t.faViaSpare}
                        {slot.replacedName
                          ? ` · ${t.faReplaces} ${slot.replacedName}`
                          : ""}
                      </Badge>
                    ) : (
                      (() => {
                        const ftw = ftwBadge[slot.ftw ?? "belum"];
                        return (
                          <Badge variant={ftw.variant} dot>
                            {t[ftw.labelKey]}
                          </Badge>
                        );
                      })()
                    )}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex min-h-[62px] items-center justify-center rounded-icon border border-dashed border-(--divider) bg-(--fill-subtle) p-3 text-[13px] text-(--text-tertiary)">
                    {t.faNoOp}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Badge variant="neutral" dot>
                      {t.faIdle}
                    </Badge>
                  </div>
                </div>
              )}

              {mode === "actual" && kind === "warn" ? (
                <p className="text-xs leading-[1.4] text-(--color-danger-text)">
                  {t.faWarnNote}
                </p>
              ) : mode === "actual" && kind === "dt" ? (
                <p className="text-xs leading-[1.4] text-(--color-danger-text)">
                  {t.faDowntimeNote}
                </p>
              ) : null}

              {mode === "plan" ? (
                <div className="mt-auto flex gap-2">
                  {canEdit && u.slots.length < FA_PLAN_MAX_OPS ? (
                    <Button
                      className="h-[34px] flex-1 text-[13px]"
                      variant={u.slots.length ? "secondary" : "primary"}
                      onClick={() => setAllocFor(u)}
                    >
                      {u.slots.length ? t.faAddOp : t.faAssign}
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    className="h-[34px] flex-1 text-[13px]"
                    onClick={() => setHistoryFor(u)}
                  >
                    {t.faHistBtn}
                  </Button>
                </div>
              ) : canIntervene && (kind === "dt" || kind === "none") ? (
                <div className="mt-auto flex gap-2">
                  <Button
                    className="h-[34px] flex-1 text-[13px]"
                    onClick={() => setAllocFor(u)}
                  >
                    {t.faIntervene}
                  </Button>
                </div>
              ) : kind === "bd" ? (
                <div className="mt-auto flex gap-2">
                  <Button
                    variant="secondary"
                    className="h-[34px] flex-1 text-[13px]"
                    pending={nav.isPending("/unit-status")}
                    onClick={() => nav.push("/unit-status")}
                  >
                    {t.faGoStatus}
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <Panel className="px-6 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{filtered}</b> {t.udbSumB}
          </FootSum>
          <Pagination
            page={cur}
            pageCount={pageCount}
            onPage={setPage}
            per={per}
            perOptions={["6", "12", "24", "48"]}
            onPer={(v) => {
              setPer(v);
              setPage(1);
            }}
          />
        </div>
      </Panel>

      {/* Below the board, the crew: who is on today and what they hold.
          PLAN reads the server and can answer that for both halves of the
          workforce at once; ACTUAL is still the static port, so it keeps the
          spare pool it has until its own generation engine lands. */}
      {mode === "plan" ? (
        <CrewTable
          board={planQ.data}
          shift={shiftF}
          onShift={setShiftF}
          onLocate={locate}
        />
      ) : null}

      {mode === "plan" ? (
        <PlanHistoryDrawer
          /* Re-read from the board, so a change made while it is open shows. */
          unit={
            historyFor
              ? (units.find((u) => u.code === historyFor.code) ?? historyFor)
              : null
          }
          onClose={() => setHistoryFor(null)}
        />
      ) : null}

      {/* pool spare — operator kompeten yang belum dapat unit */}
      {mode === "plan" ? null : (
        <Panel>
          <Toolbar className="mb-2">
            <ToolbarTitle>
              {t.faSpareTitle} ({spareShown.length}/{spare.length})
            </ToolbarTitle>
            <ToolbarGroup>
              {spareDepts.length ? (
                <Select
                  aria-label={t.faDeptAll}
                  wrapperClassName="w-auto"
                  className="h-10 w-auto pr-9"
                  value={spareDeptF}
                  onChange={(e) => {
                    setSpareDeptF(e.target.value);
                    setSparePage(1);
                  }}
                >
                  <option value="all">{t.faDeptAll}</option>
                  {spareDepts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </Select>
              ) : null}
              <CheckboxList
                {...checkboxListCopy(t)}
                label={t.faSkillFilter}
                options={spareSkills.map((code) => ({
                  value: code,
                  label: code,
                }))}
                value={spareSkillF}
                onChange={(next) => {
                  setSpareSkillF(next);
                  setSparePage(1);
                }}
              />
              <SearchInput
                className="w-[240px]"
                placeholder={t.searchOp}
                aria-label={t.searchOp}
                value={spareQ}
                onChange={(e) => {
                  setSpareQ(e.target.value);
                  setSparePage(1);
                }}
              />
            </ToolbarGroup>
          </Toolbar>
          <p className="mb-4 text-xs text-(--text-tertiary)">
            {t.faSpareSub} {t.faSpareAuto}
          </p>
          {!spareShown.length ? (
            <p className="text-sm text-(--text-tertiary)">
              {spareQ.trim() ? t.faNoMatch : t.faSpareEmpty}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3">
                {sparePageRows.map((r) => (
                  <div
                    key={r.nik}
                    className="flex items-center gap-3 rounded-icon border border-(--divider) bg-(--fill-subtle) p-3"
                  >
                    <Avatar className="flex-none text-xs">
                      {initialsOf(r.name)}
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <b
                        className="block truncate text-[13px] font-semibold"
                        title={r.name}
                      >
                        {r.name}
                      </b>
                      <span className="block truncate font-mono text-xs text-(--text-tertiary)">
                        {r.nik}
                      </span>
                      {/* Smaller than the department badge on purpose: the
                        department says who this operator belongs to, the codes
                        say what they may drive. Several of the second fit on a
                        card only if each is slighter than the one of the
                        first, and the codes are read as a set rather than
                        one at a time. */}
                      {r.skills?.length ? (
                        <span
                          className="mt-1 flex flex-wrap gap-1"
                          title={r.skills.join(" · ")}
                        >
                          {r.skills.slice(0, SPARE_SKILL_BADGES).map((code) => (
                            <span
                              key={code}
                              className="rounded-chip border border-(--badge-info-border) bg-(--badge-info-fill) px-1.5 py-px font-mono text-[10px] leading-4 font-semibold text-(--color-primary-bright)"
                            >
                              {code}
                            </span>
                          ))}
                          {r.skills.length > SPARE_SKILL_BADGES ? (
                            <span className="px-0.5 font-mono text-[10px] leading-4 text-(--text-tertiary)">
                              +{r.skills.length - SPARE_SKILL_BADGES}
                            </span>
                          ) : null}
                        </span>
                      ) : null}
                    </div>
                    {r.departmentName ? (
                      <Badge
                        variant="accent"
                        title={r.departmentName}
                        className="flex-none self-start"
                      >
                        {deptAbbrev(r.departmentName)}
                      </Badge>
                    ) : null}
                  </div>
                ))}
              </div>
              {/* Only once there is more than a page of them: a pager under six
                cards is a control that does nothing. */}
              {spareShown.length > sparePerN || sparePageCount > 1 ? (
                <PanelFoot>
                  <FootSum>
                    {t.attSumA} <b>{spareRange}</b> {t.attSumB}{" "}
                    <b>{spareShown.length}</b> {t.faSpareSumB}
                  </FootSum>
                  <Pagination
                    page={spareCur}
                    pageCount={sparePageCount}
                    onPage={setSparePage}
                    per={sparePer}
                    perOptions={["12", "24", "48"]}
                    onPer={(value) => {
                      setSparePer(value);
                      setSparePage(1);
                    }}
                  />
                </PanelFoot>
              ) : null}
            </>
          )}
        </Panel>
      )}

      {canEdit || canIntervene ? (
        <AllocDialog
          key={allocFor?.code ?? "none"}
          unit={allocFor}
          mode={mode}
          rows={dialogRows}
          shift={mode === "plan" ? (candidatesQ.data?.shift ?? null) : null}
          onClose={() => setAllocFor(null)}
          onAssign={(nik, name) => {
            if (allocFor) assign(allocFor, nik, name);
          }}
        />
      ) : null}
    </>
  );
}
