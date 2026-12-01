"use client";

import * as React from "react";

import { addDays, formatRange } from "@/lib/date-range";
import { fmt, useI18n } from "@/lib/i18n";
import {
  canClear,
  clearFilters,
  filterRows,
  type Filter,
  type FilterField,
  type RowAccess,
} from "@/lib/table-filter";
import { useUrlFilters } from "@/lib/use-url-filters";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useRangeLabels } from "@/components/ui/calendar";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import {
  NameCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  TableToolbar,
  ToolbarActions,
  ToolbarExport,
  ToolbarFilters,
  type ExportFormat,
} from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

import { isoDate } from "./fit-to-work-shared";
import {
  DEMO_DEPTS,
  DEMO_SHIFTS,
  DEMO_STATUSES,
  demoRows,
  type DemoRow,
  type DemoStatus,
} from "./table-toolbar-demo-data";

/**
 * The Table Toolbar on sample data — the agreed prototype, built from the real
 * components. A development page: reachable at /table-toolbar-demo by anyone
 * signed in, absent from the sidebar, and due to be deleted when the first
 * real table moves to the toolbar.
 */

const TONE: Record<DemoStatus, BadgeVariant> = {
  Fit: "success",
  "Istirahat kurang": "warning",
  "Tidak bekerja": "neutral",
  "Belum isi": "danger",
  Terlambat: "info",
};

/** The default window: the last seven days, today included. */
const DEFAULT_DAYS = 7;
const MAX_SPAN_DAYS = 62;

const ACCESS: RowAccess<DemoRow> = {
  date: (r) => r.date,
  operator: (r) => `${r.name} ${r.nik}`,
  dept: (r) => r.dept,
  shift: (r) => r.shift,
  unit: (r) => r.unit,
  status: (r) => r.status,
  day: (r) => r.date,
  month: (r) => r.date,
};

export function TableToolbarDemo() {
  const { t } = useI18n();
  const { pushToast } = useToast();
  /* Read once: the page is a demo, and a date that rolled over at midnight
     while it stood open would only reshuffle the sample rows. */
  const [today] = React.useState(() => isoDate(new Date()));
  const rows = React.useMemo(() => demoRows(today), [today]);

  const fields = React.useMemo<FilterField[]>(() => {
    const options = (values: readonly string[]) =>
      values.map((v) => ({ value: v, label: v }));
    const dateDefault: Filter = {
      key: "date",
      op: "range",
      value: { from: addDays(today, -(DEFAULT_DAYS - 1)), to: today },
    };
    return [
      {
        key: "date",
        label: t.lblDate,
        type: "date",
        required: true,
        default: dateDefault,
        max: today,
        maxSpanDays: MAX_SPAN_DAYS,
      },
      {
        key: "operator",
        label: t.thOperator,
        type: "text",
        placeholder: t.ttDemoOperatorPh,
      },
      {
        key: "dept",
        label: t.thDept,
        type: "multi",
        options: options(DEMO_DEPTS),
      },
      {
        key: "shift",
        label: t.thShift,
        type: "multi",
        options: options(DEMO_SHIFTS),
      },
      {
        key: "unit",
        label: t.cmUnit,
        type: "text",
        nullable: true,
        placeholder: t.ttDemoUnitPh,
      },
      {
        key: "status",
        label: t.thStatus,
        type: "multi",
        options: options(DEMO_STATUSES),
      },
      {
        key: "day",
        label: t.ttDemoDay,
        type: "date",
        mode: "day",
        max: today,
      },
      {
        key: "month",
        label: t.ttDemoMonth,
        type: "date",
        mode: "month",
        max: today,
      },
    ];
  }, [t, today]);

  const [filters, setFilters] = useUrlFilters(fields);
  const shown = React.useMemo(
    () => filterRows(rows, filters, ACCESS),
    [rows, filters]
  );
  // Once for the table, not once per row: building `Intl` formatters for
  // every one of 500 rows was the slow part of a filter change.
  const labels = useRangeLabels();

  const counts = React.useMemo(() => {
    const byField = new Map<string, Map<string, number>>();
    for (const key of ["dept", "shift", "status"] as const) {
      const tally = new Map<string, number>();
      for (const row of rows)
        tally.set(row[key], (tally.get(row[key]) ?? 0) + 1);
      byField.set(key, tally);
    }
    return byField;
  }, [rows]);

  function exportRows(format: ExportFormat) {
    const date = filters.find((f) => f.key === "date");
    const span =
      date?.op === "range" && date.value.from
        ? `_${date.value.from}_${date.value.to ?? date.value.from}`
        : "";
    pushToast(
      "info",
      fmt(t.ttExportReady, { name: `fit-to-work${span}.${format}` }),
      fmt(t.ttExportDemo, { n: shown.length })
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.ttDemoTitle} sub={t.ttDemoSub} />

      <Panel>
        <TableToolbar>
          <ToolbarFilters
            fields={fields}
            value={filters}
            onChange={setFilters}
            today={today}
            count={(key, value) => counts.get(key)?.get(value)}
          />
          <ToolbarActions>
            <ToolbarExport rows={shown.length} onExport={exportRows} />
          </ToolbarActions>
        </TableToolbar>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.lblDate}</TableHead>
                <TableHead>{t.thOperator}</TableHead>
                <TableHead>{t.thDept}</TableHead>
                <TableHead>{t.thShift}</TableHead>
                <TableHead>{t.cmUnit}</TableHead>
                <TableHead>{t.thSleep}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {shown.length ? (
                shown.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-mono whitespace-nowrap">
                      {formatRange(
                        { from: row.date, to: row.date },
                        "day",
                        today,
                        labels
                      )}
                    </TableCell>
                    <TableCell>
                      <NameCell name={row.name} sub={row.nik} />
                    </TableCell>
                    <TableCell>{row.dept}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {row.shift}
                    </TableCell>
                    <TableCell className="font-mono">
                      {row.unit ?? (
                        <span className="text-(--text-disabled)">—</span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono whitespace-nowrap">
                      {row.sleepHours === null ? (
                        <span className="text-(--text-disabled)">—</span>
                      ) : (
                        `${row.sleepHours.toFixed(1)} j`
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={TONE[row.status]}>{row.status}</Badge>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <tr>
                  <TableCell colSpan={7} className="py-14 text-center">
                    <b className="mb-1 block text-[15px]">{t.ttEmptyT}</b>
                    <span className="text-(--text-secondary)">
                      {t.ttEmptyB}
                    </span>
                    {canClear(fields, filters) ? (
                      <div className="mt-4">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setFilters(clearFilters(fields))}
                        >
                          {t.ttClearAllFilters}
                        </Button>
                      </div>
                    ) : null}
                  </TableCell>
                </tr>
              )}
            </TableBody>
          </Table>
        </div>

        <PanelFoot>
          <FootSum>
            {fmt(t.ttShowing, { shown: shown.length, total: rows.length })}
          </FootSum>
        </PanelFoot>
      </Panel>
    </div>
  );
}
