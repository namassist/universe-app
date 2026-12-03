"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ClipboardCheck,
  FileSpreadsheet,
  Fingerprint,
  HardHat,
  HeartPulse,
  SearchX,
  TriangleAlert,
  Truck,
  UserX,
  type LucideIcon,
} from "lucide-react";

import {
  REPORT_COLUMNS,
  REPORT_KINDS,
  REPORT_NEEDS_BOARD,
  REPORT_TODAY_ONLY,
  type ReportKind,
  type ShiftKind,
} from "@universe/contracts";

import { errorMessage, fetchBlob } from "@/lib/api";
import { menuLabel, reportDescription, reportLabel, useI18n } from "@/lib/i18n";
import { positionOptions, type PositionChoice } from "@/lib/position-choices";
import {
  reportDepartmentsQueryOptions,
  reportQuery,
  reportQueryOptions,
} from "@/lib/queries/reports";
import { siteDay } from "@/lib/site-clock";
import { type Filter, type FilterField } from "@/lib/table-filter";
import { queryToParams } from "@/lib/table-filter-query";
import { useUrlFilters } from "@/lib/use-url-filters";
import { cn } from "@/lib/utils";
import { useRole } from "@/components/providers/role-context";
import { Pagination, usePagination } from "@/components/ui/pagination";
import {
  FootSum,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarTitle,
} from "@/components/ui/panel";
import { StateBox } from "@/components/ui/state-box";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import {
  TableToolbar,
  ToolbarActions,
  ToolbarExport,
  ToolbarFilters,
} from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

const KIND_ICON: Record<ReportKind, LucideIcon> = {
  "equipment-no-operator": Truck,
  "operator-no-equipment": UserX,
  "operator-no-ftw": HeartPulse,
  "operator-no-finger": Fingerprint,
  "final-validation": ClipboardCheck,
  "induction-operators": HardHat,
};

/** The shift being mustered: Siang before noon, Malam after — as elsewhere. */
const shiftNow = (): ShiftKind =>
  new Date().getHours() < 12 ? "day" : "night";

/**
 * One report to choose. A button, not a link: choosing one keeps the date,
 * shift and department already set, which is how somebody walks the
 * reports of one morning.
 */
function ReportCard({
  kind,
  active,
  onPick,
}: {
  kind: ReportKind;
  active: boolean;
  onPick: (kind: ReportKind) => void;
}) {
  const { t } = useI18n();
  const Icon = KIND_ICON[kind];
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onPick(kind)}
      className={cn(
        "flex cursor-pointer flex-col items-start gap-3 rounded-card p-5 text-left glass-card transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-[rgba(0,212,255,.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        active && "border-[rgba(0,212,255,.45)] bg-[rgba(0,212,255,.08)]"
      )}
    >
      <span
        className={cn(
          "grid size-11 place-items-center rounded-icon border border-(--divider) bg-(--fill-subtle) [&_svg]:size-5",
          active ? "text-primary-bright" : "text-(--text-secondary)"
        )}
      >
        <Icon />
      </span>
      <span className="text-sm font-semibold">{reportLabel(t, kind)}</span>
      <span className="text-xs leading-relaxed text-(--text-secondary)">
        {reportDescription(t, kind)}
      </span>
    </button>
  );
}

/** Changing any of these makes another sheet, whose positions differ. */
const SHEET_FIELDS = ["date", "department", "shift"] as const;

/**
 * The chosen report: its filters, its table, and its workbook.
 *
 * Renders the moment a card is chosen: the date and shift are required and
 * start at today and the shift being mustered. Department opens on the whole
 * site for a role that sees it, and is locked to its own for one scoped to a
 * department; the API enforces the second either way, and the chip only says
 * so. The filters live in the URL and outlast a change of report, which is
 * how somebody walks the reports of one morning.
 *
 * A today-only report (Induction Operators) shows today's date, locked, and
 * no shift: the API reads its own today and refuses any other day.
 */
function ReportView({ kind }: { kind: ReportKind }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { scope } = useRole();
  const [exporting, setExporting] = React.useState(false);

  const todayOnly = REPORT_TODAY_ONLY[kind];
  const deptQ = useQuery(reportDepartmentsQueryOptions());
  /* A department-scoped role is offered its own department alone. */
  const ownDepartment =
    scope !== "all" && deptQ.data?.length === 1 ? deptQ.data[0] : undefined;

  /* Read once, so midnight does not move a report somebody is reading. */
  const [today] = React.useState(siteDay);
  const [shiftDefault] = React.useState(shiftNow);

  /* The positions come with the report (only those its sheet holds, so
     every choice yields rows), but the fields are needed before it is asked
     for: they are the last Final Validation answer's, held here. */
  const [sheetPositions, setSheetPositions] = React.useState<
    readonly PositionChoice[]
  >([]);

  const fields = React.useMemo<FilterField[]>(() => {
    const date: FilterField = {
      key: "date",
      label: t.lblDate,
      type: "date",
      mode: "day",
      max: today,
      required: true,
      /* Today only: shown, fixed, and never sent. */
      locked: todayOnly,
      default: { key: "date", op: "range", value: { from: today, to: today } },
    };
    /* No "all", by design: a report is one shift. */
    const shift: FilterField = {
      key: "shift",
      label: t.rptShift,
      type: "multi",
      single: true,
      required: true,
      default: { key: "shift", op: "any", value: [shiftDefault] },
      options: [
        { value: "day", label: t.shiftDay },
        { value: "night", label: t.shiftNight },
      ],
    };
    const department: FilterField = {
      key: "department",
      label: t.thDept,
      type: "multi",
      hidden: !deptQ.data?.length,
      options: (deptQ.data ?? []).map((d) => ({
        value: d.id,
        label: `${d.name} · ${d.company}`,
      })),
      ...(ownDepartment
        ? {
            locked: true,
            default: {
              key: "department",
              op: "any",
              value: [ownDepartment.id],
            },
          }
        : {}),
    };
    /* Searchable: a site has dozens of positions (owner, 2026-10-11). */
    const position: FilterField = {
      key: "position",
      label: t.thPos,
      type: "multi",
      dependsOn: SHEET_FIELDS,
      options: positionOptions(sheetPositions),
    };
    return [
      date,
      ...(todayOnly ? [] : [shift]),
      department,
      ...(kind === "final-validation" ? [position] : []),
    ];
  }, [
    t,
    today,
    shiftDefault,
    todayOnly,
    kind,
    deptQ.data,
    ownDepartment,
    sheetPositions,
  ]);
  const [filters, setUrlFilters] = useUrlFilters(fields);

  const query = reportQuery(kind, filters);
  /* A department in the URL is checked against the caller's list first, and
     a scoped caller's is locked to theirs before anything is asked. */
  const reportQ = useQuery({
    /* The day read at each render, not once: a today-only report left open
       past midnight keys a new day rather than yesterday's cached rows. */
    ...reportQueryOptions(kind, query, siteDay()),
    enabled: !deptQ.isPending,
  });

  const answered =
    kind === "final-validation" ? reportQ.data?.positions : undefined;
  if (answered && answered !== sheetPositions) setSheetPositions(answered);

  const columns = REPORT_COLUMNS[kind];
  const rows = reportQ.data?.rows ?? [];
  const pg = usePagination(rows, "25");
  const noBoard =
    REPORT_NEEDS_BOARD[kind] && reportQ.data?.boardGenerated === false;

  /* A new sheet starts on its first page. */
  function setFilters(next: readonly Filter[]) {
    setUrlFilters(next);
    pg.setPage(1);
  }

  async function exportSheet() {
    setExporting(true);
    try {
      // fetchBlob, not Eden — Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts).
      const blob = await fetchBlob(
        `/v1/reports/${kind}/export?${queryToParams(query)}`
      );
      /* The day the rows are for: the server's own for a today-only report. */
      const date = query.date ?? reportQ.data?.date ?? today;
      const shift = query.shift === "night" ? t.shiftNight : t.shiftDay;
      const shiftPart = todayOnly ? "" : `-${shift.toLowerCase()}`;
      const name = `${kind}-${date}${shiftPart}.xlsx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(
        "success",
        t.toastExportT,
        `${name} · ${rows.length} ${t.rptRows}`
      );
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.rptLoadErr
      );
    } finally {
      setExporting(false);
    }
  }

  const body = (() => {
    if (reportQ.isPending || deptQ.isPending) return <TableSkeleton />;
    if (reportQ.isError)
      return (
        <StateBox
          icon={<TriangleAlert />}
          title={t.rptLoadErr}
          body={errorMessage(reportQ.error, t.rptLoadErr)}
        />
      );
    if (noBoard)
      return (
        <StateBox
          icon={<FileSpreadsheet />}
          title={t.rptNoBoardT}
          body={t.rptNoBoardB}
        />
      );
    if (!rows.length)
      return (
        <StateBox icon={<SearchX />} title={t.rptEmptyT} body={t.rptEmptyB} />
      );
    return (
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-14 text-center">{t.cmNo}</TableHead>
              {columns.map((c) => (
                <TableHead key={c.key}>{c.header}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pg.rows.map((row, i) => (
              <TableRow key={`${row.nik ?? row.unit}-${i}`}>
                <TableCell className="text-center font-mono text-(--text-secondary)">
                  {(pg.page - 1) * Number(pg.per) + i + 1}
                </TableCell>
                {columns.map((c) => (
                  <TableCell
                    key={c.key}
                    className={cn(
                      (c.key === "nik" || c.key === "jamIn") && "font-mono",
                      c.key === "unit" && "font-semibold"
                    )}
                  >
                    {row[c.key] || "—"}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  })();

  return (
    <Panel>
      <Toolbar>
        <ToolbarTitle>{reportLabel(t, kind)}</ToolbarTitle>
      </Toolbar>
      <TableToolbar>
        <ToolbarFilters
          fields={fields}
          value={filters}
          onChange={setFilters}
          today={today}
        />
        <ToolbarActions>
          <ToolbarExport
            rows={noBoard ? 0 : rows.length}
            formats={["xlsx"]}
            busy={exporting}
            onExport={exportSheet}
          />
        </ToolbarActions>
      </TableToolbar>

      {kind !== "equipment-no-operator" ? (
        <p className="mb-4 text-xs text-(--text-tertiary)">
          {todayOnly ? t.rptTodayNote : t.rptNowNote}
        </p>
      ) : null}

      {body}

      {rows.length && !noBoard ? (
        <PanelFoot>
          <FootSum>
            <b>{pg.range}</b> / <b>{pg.total}</b> {t.rptRows}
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
      ) : null}
    </Panel>
  );
}

/**
 * The Report menu: pick a report, then read it for a date, shift and
 * department — or, for Induction Operators, today — or take it away as the
 * site's template workbook.
 *
 * Read-only for every role that holds it, so it takes no access mode.
 */
export function ReportMenu() {
  const { t } = useI18n();
  const [kind, setKind] = React.useState<ReportKind | null>(null);

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={menuLabel(t, "report")} sub={t.rptSub} />

      <section aria-label={t.rptPick}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {REPORT_KINDS.map((k) => (
            <ReportCard key={k} kind={k} active={kind === k} onPick={setKind} />
          ))}
        </div>
      </section>

      {kind ? <ReportView kind={kind} /> : null}
    </div>
  );
}
