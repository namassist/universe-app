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

import type { AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import {
  rosterCorrectionsQueryOptions,
  rosterCorrectionsRoot,
  type RosterCorrectionRow,
} from "@/lib/queries/roster-corrections";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import {
  FootSum,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarGroup,
  ToolbarTitle,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { StateBox } from "@/components/ui/state-box";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";

/** The site's calendar day, `YYYY-MM-DD` — the browser is on site time. */
const localDay = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString("sv-SE");
};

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

  const [q, setQ] = React.useState("");
  const needle = React.useDeferredValue(q.trim());
  const [from, setFrom] = React.useState(() => localDay(-7));
  const [to, setTo] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [per, setPer] = React.useState("25");

  /* Paged by the API: a month is several hundred corrections. Any change to
     what is asked for is a new result set, so it starts again at page 1 —
     set here rather than in an effect, which would fetch the old page once. */
  const refilter = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };

  const listQ = useQuery({
    ...rosterCorrectionsQueryOptions({
      q: needle,
      from,
      to,
      page,
      pageSize: Number(per),
    }),
    placeholderData: keepPreviousData,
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
        <Toolbar>
          <ToolbarTitle>{t.rcListT}</ToolbarTitle>
          <ToolbarGroup>
            <SearchInput
              className="w-[240px]"
              placeholder={t.rcSearch}
              aria-label={t.rcSearch}
              value={q}
              onChange={(e) => refilter(setQ)(e.target.value)}
            />
            <Input
              type="date"
              className="w-[160px]"
              aria-label={t.rcFrom}
              value={from}
              onChange={(e) => refilter(setFrom)(e.target.value)}
            />
            <Input
              type="date"
              className="w-[160px]"
              aria-label={t.rcTo}
              value={to}
              onChange={(e) => refilter(setTo)(e.target.value)}
            />
          </ToolbarGroup>
        </Toolbar>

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
          />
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
            onPer={refilter(setPer)}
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
