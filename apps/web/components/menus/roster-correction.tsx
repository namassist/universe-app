"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Plus, Search, Undo2 } from "lucide-react";

import { ROSTER_CODES } from "@universe/contracts";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import { masterQueryOptions } from "@/lib/queries/master";
import {
  rosterCorrectionsQueryOptions,
  rosterCorrectionsRoot,
  type RosterCorrectionQuery,
  type RosterCorrectionRow,
} from "@/lib/queries/roster-corrections";
import { siteDay } from "@/lib/site-clock";
import {
  canClear,
  clearFilters,
  type Filter,
  type FilterField,
} from "@/lib/table-filter";
import { filtersToQuery, type QuerySpecs } from "@/lib/table-filter-query";
import { useUrlFilters } from "@/lib/use-url-filters";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { StateBox } from "@/components/ui/state-box";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableToolbar, ToolbarFilters } from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

/** The site's calendar day, `YYYY-MM-DD` — the browser is on site time. */
const localDay = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString("sv-SE");
};

/**
 * Which API parameter each toolbar field speaks
 * (`apps/api/docs/table-filter-api.md` §2.4).
 */
const CORRECTION_QUERY: QuerySpecs = {
  q: { kind: "search" },
  date: { kind: "range", from: "from", to: "to" },
  department: { kind: "list", param: "departmentId" },
  status: {
    kind: "pair",
    param: "revoked",
    values: { active: false, revoked: true },
  },
  toCode: { kind: "list", param: "toCode" },
};

/** The window the list opens on: the last seven days, onwards. */
const OPENING_DAYS = 7;

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * Koreksi Roster — a day set by hand above unggul_att.
 *
 * For the call-in that unggul_att learns of only after the shift has started:
 * rostered N, working the morning. The correction takes effect at once and
 * outlives every later pull; withdrawing it hands the day back to the source.
 * Corrections are added on their own page, several people for one date at a
 * time (`roster-correction-new.tsx`); this screen lists and withdraws them.
 * A board already generated is not rebuilt — a correction after the muster is
 * followed by a manual placement on Unit No-Operator.
 */
export function RosterCorrectionMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const canW = mode === "manage";
  const router = useRouter();

  const [page, setPage] = React.useState(1);
  const [per, setPer] = React.useState("25");

  /* Read from the catalogue; a role without it gets no department field
     rather than one with nothing to choose. */
  const departments = useQuery(masterQueryOptions("departemen", true));
  const fields = React.useMemo<FilterField[]>(
    () => [
      {
        key: "q",
        label: t.ttSearchField,
        type: "text",
        ops: ["contains", "ncontains"],
        placeholder: t.rcSearch,
      },
      /* Either end may be left open: "since last week" is the usual ask. */
      { key: "date", label: t.rcThDate, type: "date", openEnded: true },
      {
        key: "department",
        label: t.thDept,
        type: "multi",
        hidden: !departments.data?.length,
        options: (departments.data ?? []).map((d) => ({
          value: d.id,
          label: d.name,
        })),
      },
      {
        key: "status",
        label: t.thStatus,
        type: "multi",
        options: [
          { value: "active", label: t.rcStActive },
          { value: "revoked", label: t.rcStRevoked },
        ],
      },
      {
        key: "toCode",
        label: t.rcThToCode,
        type: "multi",
        options: ROSTER_CODES.map((code) => ({ value: code, label: code })),
      },
    ],
    [t, departments.data]
  );
  /* Opens on the last week, as it always has; removing that chip means every
     date (`useUrlFilters`, `initial`). Read once, so midnight does not move
     a window somebody is reading. */
  const [opening] = React.useState<Filter[]>(() => [
    {
      key: "date",
      op: "range",
      value: { from: localDay(-OPENING_DAYS), to: null },
    },
  ]);
  const [filters, setUrlFilters] = useUrlFilters(fields, { initial: opening });

  /* Paged by the API: a month is several hundred corrections. Any change to
     what is asked for is a new result set, so it starts again at page 1 —
     set here rather than in an effect, which would fetch the old page once. */
  function setFilters(next: readonly Filter[]) {
    setUrlFilters(next);
    setPage(1);
  }
  const filtered = filtersToQuery(filters, CORRECTION_QUERY);
  const query = filtered
    ? ({ ...filtered, page, pageSize: Number(per) } as RosterCorrectionQuery)
    : null;

  const listQ = useQuery({
    ...rosterCorrectionsQueryOptions(query),
    placeholderData: keepPreviousData,
    /* A department in the URL is checked against the catalogue. */
    enabled: !departments.isPending,
  });
  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / Number(per)));
  const range = total
    ? `${(page - 1) * Number(per) + 1}–${Math.min(total, page * Number(per))}`
    : "0";

  const [revokeTarget, setRevokeTarget] =
    React.useState<RosterCorrectionRow | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: rosterCorrectionsRoot });

  const revoke = useMutation({
    mutationFn: async (row: RosterCorrectionRow) => {
      const { data, error } = await api.v1["roster-corrections"]({
        id: row.id,
      }).revoke.post();
      if (error) throw error;
      return data;
    },
    onSuccess: async (row) => {
      await invalidate();
      pushToast(
        "success",
        t.rcRevoked,
        fmt(t.rcRevokedB, {
          name: row.name,
          date: row.date,
          code: row.fromCode ?? t.rcEmptyCode,
        })
      );
      setRevokeTarget(null);
    },
    onError: (error) =>
      pushToast("error", t.rcRevokeFail, errorMessage(error, t.loginErr)),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={menuLabel(t, "roster-correction")} sub={t.rcSub}>
        {canW ? (
          <Button onClick={() => router.push("/roster-correction/new")}>
            <Plus />
            {t.rcAdd}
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

        {rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.rcThDate}</TableHead>
                <TableHead>{t.cmNik}</TableHead>
                <TableHead>{t.thNama}</TableHead>
                <TableHead>{t.thDept}</TableHead>
                <TableHead>{t.rcThRoster}</TableHead>
                <TableHead>{t.rcThReason}</TableHead>
                <TableHead>{t.rcThCreated}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                {canW ? (
                  <TableHead style={{ width: 70 }}>{t.thAct}</TableHead>
                ) : null}
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-mono whitespace-nowrap tabular-nums">
                    {r.date}
                  </TableCell>
                  <TableCell className="font-mono">{r.nik}</TableCell>
                  <TableCell className="font-semibold">{r.name}</TableCell>
                  <TableCell>{r.departmentName}</TableCell>
                  <TableCell className="font-mono whitespace-nowrap">
                    {r.fromCode ?? "—"} → <b>{r.toCode}</b>
                  </TableCell>
                  <TableCell className="max-w-[260px]">{r.reason}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">
                    {r.createdByName}
                    <div className="text-(--text-tertiary)">
                      {stamp(r.createdAt)}
                    </div>
                  </TableCell>
                  <TableCell>
                    {r.revokedAt ? (
                      <Badge
                        variant="neutral"
                        title={fmt(t.rcRevokedBy, {
                          name: r.revokedByName ?? "—",
                          at: stamp(r.revokedAt),
                        })}
                      >
                        {t.rcStRevoked}
                      </Badge>
                    ) : (
                      <Badge variant="success" dot>
                        {t.rcStActive}
                      </Badge>
                    )}
                  </TableCell>
                  {canW ? (
                    <TableCell>
                      {r.revokedAt ? null : (
                        <IconButton
                          danger
                          aria-label={t.rcRevokeAria}
                          onClick={() => setRevokeTarget(r)}
                        >
                          <Undo2 />
                        </IconButton>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={listQ.isError ? t.rcLoadFail : t.noResTitle}
            body={
              listQ.isError ? errorMessage(listQ.error, t.loginErr) : t.rcEmptyB
            }
          >
            {!listQ.isError && canClear(fields, filters) ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => setFilters(clearFilters(fields))}
              >
                {t.ttClearAllFilters}
              </Button>
            ) : null}
          </StateBox>
        )}

        <PanelFoot>
          <FootSum>
            {t.rcSumA} <b>{range}</b> {t.rcSumB} <b>{total}</b> {t.rcSumC}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={setPage}
            per={per}
            perOptions={["10", "25", "50"]}
            onPer={(value) => {
              setPer(value);
              setPage(1);
            }}
          />
        </PanelFoot>
      </Panel>

      <Dialog
        open={!!revokeTarget}
        onClose={() => setRevokeTarget(null)}
        labelledBy="rcr-t"
      >
        <DialogIcon variant="danger">
          <Undo2 />
        </DialogIcon>
        <DialogTitle id="rcr-t">{t.rcRevokeT}</DialogTitle>
        <DialogBody>
          {fmt(t.rcRevokeB1, {
            name: revokeTarget?.name ?? "",
            date: revokeTarget?.date ?? "",
          })}{" "}
          <b>{revokeTarget?.fromCode ?? t.rcEmptyCode}</b>
          {t.rcRevokeB2}
        </DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setRevokeTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={revoke.isPending}
            onClick={() => revokeTarget && revoke.mutate(revokeTarget)}
          >
            {t.rcRevokeBtn}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
