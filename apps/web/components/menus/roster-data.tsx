"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, RefreshCw, Search } from "lucide-react";

import type { AccessMode } from "@/lib/access";
import { api, API_URL, errorMessage, fetchBlob, unwrap } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { masterQueryOptions, type MasterRecord } from "@/lib/queries/master";
import {
  rosterDocumentsQueryOptions,
  type RosterDocumentRow,
  type RosterQuery,
} from "@/lib/queries/roster";
import { siteDay } from "@/lib/site-clock";
import type { Filter, FilterField } from "@/lib/table-filter";
import { filtersToQuery, type QuerySpecs } from "@/lib/table-filter-query";
import { useUrlFilters } from "@/lib/use-url-filters";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { Pagination, usePagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { StateBox } from "@/components/ui/state-box";
import {
  NameCell,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { TableToolbar, ToolbarFilters } from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

/**
 * Which API parameter each toolbar field speaks
 * (`apps/api/docs/table-filter-api.md` §2.3). A document is one month of one
 * year, so the period is a `month` field, never a month-of-year.
 */
const ROSTER_QUERY: QuerySpecs = {
  q: { kind: "search" },
  department: { kind: "list", param: "departmentId", uuid: true },
  status: {
    kind: "pair",
    param: "status",
    values: { aktif: "aktif", arsip: "arsip" },
  },
  month: { kind: "month", param: "month" },
};

const choices = (rows: readonly MasterRecord[] | undefined) =>
  (rows ?? []).map((r) => ({ value: r.id, label: r.name }));

/** "2026-07-01" → "Juli 2026", the period an operator recognises. */
function monthLabel(month: string, lang: string): string {
  const [year, m] = [month.slice(0, 4), Number(month.slice(5, 7))];
  const name = new Date(Date.UTC(2026, m - 1, 1)).toLocaleDateString(
    lang === "en" ? "en-GB" : "id-ID",
    { month: "long", timeZone: "UTC" }
  );
  return `${name} ${year}`;
}

/** An upload's timestamp as a plain date, in the reader's locale. */
function dateLabel(iso: string, lang: string): string {
  return new Date(iso).toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function RosterDataMenu({ mode }: { mode: AccessMode }) {
  const { t, lang } = useI18n();
  const { pushToast } = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const base = `/roster-data`;
  const canW = mode === "manage";

  /*
   * The escape hatch beside the scheduled pull, the same one the readiness
   * screens have. unggul_att owns the roster; there is nothing to upload here
   * and nothing to edit — the only action left is "fetch it again now".
   */
  const sync = useMutation({
    mutationFn: () => unwrap(api.v1.roster.sync.post()),
    onSuccess: (result) => {
      pushToast("success", t.rdSyncT, `${result.upserted} ${t.rdSyncD}`);
      void queryClient.invalidateQueries({ queryKey: ["roster-documents"] });
    },
    onError: (error) =>
      pushToast("error", t.rdSyncErrT, errorMessage(error, t.rdLoadErr)),
  });

  /* Every filter is sent to the API rather than applied to a loaded list: the
     search reaches the joined department and uploader names, which this side
     holds only as rendered text. The filters live in the URL. */
  const departmentsQ = useQuery(masterQueryOptions("departemen", true));
  const fields = React.useMemo<FilterField[]>(
    () => [
      {
        key: "q",
        label: t.ttSearchField,
        type: "text",
        ops: ["contains", "ncontains"],
        placeholder: t.rdSearchPh,
      },
      {
        key: "department",
        label: t.thDept,
        type: "multi",
        options: choices(departmentsQ.data),
      },
      {
        key: "status",
        label: t.thStatus,
        type: "multi",
        options: [
          { value: "aktif", label: t.stAktif },
          { value: "arsip", label: t.stArsip },
        ],
      },
      { key: "month", label: t.thPeriod, type: "date", mode: "month" },
    ],
    [t, departmentsQ.data]
  );
  const [filters, setUrlFilters] = useUrlFilters(fields);
  const query = filtersToQuery(filters, ROSTER_QUERY) as RosterQuery | null;

  /* The department choice in the URL is checked against the catalogue, so the
     list waits for it rather than asking once unfiltered. */
  const documentsQ = useQuery({
    ...rosterDocumentsQueryOptions(query),
    enabled: !departmentsQ.isPending,
  });

  const rows: RosterDocumentRow[] = React.useMemo(
    () => documentsQ.data ?? [],
    [documentsQ.data]
  );
  const pg = usePagination(rows);

  /* A new result set starts on its first page. */
  function setFilters(next: readonly Filter[]) {
    setUrlFilters(next);
    pg.setPage(1);
  }

  /**
   * The document as a spreadsheet, generated from the stored days.
   *
   * `fetchBlob` rather than Eden: Treaty decodes an unrecognised body as text,
   * and a workbook that survives that downloads and then refuses to open.
   */
  async function download(row: RosterDocumentRow) {
    try {
      const blob = await fetchBlob(`/v1/roster/${row.id}/export`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = row.fileName || `roster_${row.month.slice(0, 7)}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.rdDlT, row.fileName);
    } catch (error) {
      pushToast("error", t.rdDlErrT, errorMessage(error, t.rdLoadErr));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.navRD} sub={t.rdSub}>
        {canW ? (
          <Button onClick={() => sync.mutate()} disabled={sync.isPending}>
            <RefreshCw
              className={sync.isPending ? "animate-spin" : undefined}
            />
            {t.rdSync}
          </Button>
        ) : null}
      </PageTitle>

      <Panel>
        <TableToolbar>
          <ToolbarFilters
            fields={fields}
            value={filters}
            onChange={setFilters}
            today={siteDay()}
          />
        </TableToolbar>

        {documentsQ.isPending || departmentsQ.isPending ? (
          <TableSkeleton rows={6} />
        ) : pg.rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.thPeriod}</TableHead>
                <TableHead>{t.thDept}</TableHead>
                <TableHead className="max-xl:hidden">{t.thUploaded}</TableHead>
                <TableHead>{t.thEmpN}</TableHead>
                <TableHead>{t.thRows}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                <TableHead>{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {pg.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <NameCell
                      name={monthLabel(r.month, lang)}
                      sub={r.fileName}
                    />
                  </TableCell>
                  <TableCell>{r.departmentName}</TableCell>
                  <TableCell className="max-xl:hidden">
                    <NameCell
                      name={
                        <span className="font-medium">
                          {r.uploadedByName ?? t.rdSourceMirror}
                        </span>
                      }
                      sub={dateLabel(r.createdAt, lang)}
                    />
                  </TableCell>
                  <TableCell className="font-mono">{r.employeeCount}</TableCell>
                  <TableCell className="font-mono">{r.dayCount}</TableCell>
                  <TableCell>
                    <Badge
                      variant={r.status === "aktif" ? "success" : "neutral"}
                      dot
                    >
                      {r.status === "aktif" ? t.stAktif : t.stArsip}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <IconButton
                        aria-label={t.rdDetail}
                        onClick={() => router.push(`${base}/detail?p=${r.id}`)}
                      >
                        <Eye />
                      </IconButton>
                      <IconButton
                        aria-label={t.rdDl}
                        onClick={() => void download(r)}
                      >
                        <Download />
                      </IconButton>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={documentsQ.isError ? t.rdLoadErr : t.noResTitle}
            body={
              documentsQ.isError
                ? errorMessage(documentsQ.error, t.rdLoadErr)
                : filters.length
                  ? t.rdEmptyB
                  : t.rdEmptyNone
            }
          >
            {documentsQ.isError ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => void documentsQ.refetch()}
              >
                {t.rdRetry}
              </Button>
            ) : null}
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{pg.range}</b> {t.attSumB} <b>{pg.total}</b>{" "}
            {t.rdSumB}
          </FootSum>
          <Pagination
            page={pg.page}
            pageCount={pg.pageCount}
            onPage={pg.setPage}
            per={pg.per}
            perOptions={["10", "25", "50"]}
            onPer={pg.setPer}
          />
        </PanelFoot>
      </Panel>
    </div>
  );
}

export { API_URL };
