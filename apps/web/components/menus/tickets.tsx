"use client";

import * as React from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Printer } from "lucide-react";

import { type AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import {
  ticketPrintersQueryOptions,
  ticketsQueryOptions,
  type TicketFilters,
} from "@/lib/queries/tickets";
import { siteDay } from "@/lib/site-clock";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Pagination } from "@/components/ui/pagination";
import {
  FootSum,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarGroup,
} from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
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

/** The site's day, not UTC's: before 08:00 WITA those differ. */
const today = () => siteDay();

/**
 * The slips, and the ones still owed.
 *
 * Its own menu rather than a tab on the tap monitor: that screen is read while
 * asking about a tap, this one while asking about a slip. The two questions
 * arrive from different people — a supervisor checking whether somebody tapped,
 * and an operator standing at the booth with an empty hand.
 */
export function TicketsMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [date, setDate] = React.useState(today());
  const canW = mode === "manage";
  const queryClient = useQueryClient();

  const [department, setDepartment] = React.useState("");
  const [role, setRole] = React.useState("");
  const [shift, setShift] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [per, setPer] = React.useState("50");

  /* Paged by the API: a muster day is more than a thousand slips. Any change
     to what is asked for is a new result set, so it starts again at page 1 —
     set here rather than in an effect, which would fetch the old page once. */
  const refilter = (set: (value: string) => void) => (value: string) => {
    set(value);
    setPage(1);
  };

  /* The search runs server-side, so it is debounced rather than sent per
     keystroke. */
  const [typed, setTyped] = React.useState("");
  const [q, setQ] = React.useState("");
  React.useEffect(() => {
    const timer = setTimeout(() => {
      setQ(typed.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [typed]);

  /* An empty select means "all", which is an absent parameter rather than an
     empty one — the API reads a blank string as a value to match. */
  const filters: TicketFilters = React.useMemo(
    () => ({
      ...(q ? { q } : {}),
      ...(department ? { departmentId: department } : {}),
      ...(role ? { role: role as "standing" | "spare" } : {}),
      ...(shift ? { shift: shift as "day" | "night" } : {}),
      ...(status ? { status: status as "printed" | "failed" | "dry" } : {}),
      page,
      pageSize: Number(per),
    }),
    [q, department, role, shift, status, page, per]
  );

  /* The previous page stays on screen while the next loads, rather than the
     table blinking empty on every turn and every ten-second refresh. */
  const ticketsQ = useQuery({
    ...ticketsQueryOptions(date, filters),
    placeholderData: keepPreviousData,
  });
  const tickets = ticketsQ.data;
  const pageCount = Math.max(1, Math.ceil((tickets?.total ?? 0) / Number(per)));

  /* The ticket a reprint is being asked for, and where it should go. "" is
     the printer the slip first went to; anything else is a printer chosen
     because that one is dead (owner, 2026-10-10). */
  const [reprintFor, setReprintFor] = React.useState<ReprintTarget | null>(
    null
  );
  const [printerChoice, setPrinterChoice] = React.useState("");
  const printersQ = useQuery({
    ...ticketPrintersQueryOptions(),
    enabled: reprintFor !== null,
  });

  const reprint = useMutation({
    mutationFn: async (input: { id: string; printerId: string }) => {
      const result = await api.v1
        .tickets({ id: input.id })
        .reprint.post(input.printerId ? { printerId: input.printerId } : {});
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (r) => {
      setReprintFor(null);
      await queryClient.invalidateQueries({ queryKey: ["tickets"] });
      pushToast(
        r.status === "printed" ? "success" : "error",
        t.tkPrintT,
        r.status === "printed" ? t.tkPrinted : t.tkRefused
      );
    },
    onError: (error) =>
      pushToast("error", t.tkPrintT, errorMessage(error, t.tkFailed)),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={menuLabel(t, "tiket")} sub={t.tkSub} />

      <Panel>
        <Toolbar>
          <ToolbarGroup>
            <Input
              type="date"
              value={date}
              max={today()}
              onChange={(e) => refilter(setDate)(e.target.value || today())}
              className="w-[170px]"
            />
            <SearchInput
              className="w-[240px]"
              placeholder={t.tkSearchPh}
              aria-label={t.tkSearchAria}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onClear={() => setTyped("")}
            />
            {/* Options come from the whole day, so picking one department does
                not empty the list you would use to pick another. */}
            <Select
              wrapperClassName="w-[210px]"
              value={department}
              onChange={(e) => refilter(setDepartment)(e.target.value)}
              aria-label={t.thDept}
            >
              <option value="">{t.allDepts}</option>
              {(tickets?.departments ?? []).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
            <Select
              wrapperClassName="w-[170px]"
              value={role}
              onChange={(e) => refilter(setRole)(e.target.value)}
              aria-label={t.tkRoleAria}
            >
              <option value="">{t.tkRoleAll}</option>
              <option value="standing">{t.tkRoleStanding}</option>
              <option value="spare">{t.cmSpare}</option>
            </Select>
            <Select
              wrapperClassName="w-[150px]"
              value={shift}
              onChange={(e) => refilter(setShift)(e.target.value)}
              aria-label={t.thShift}
            >
              <option value="">{t.tkShiftAll}</option>
              <option value="day">{t.shiftDay}</option>
              <option value="night">{t.shiftNight}</option>
            </Select>
            <Select
              wrapperClassName="w-[170px]"
              value={status}
              onChange={(e) => refilter(setStatus)(e.target.value)}
              aria-label={t.tkStatusAria}
            >
              <option value="">{t.allStatus}</option>
              <option value="printed">{t.tkStPrinted}</option>
              <option value="failed">{t.tkStFailed}</option>
              <option value="dry">{t.tkStDry}</option>
            </Select>
          </ToolbarGroup>
        </Toolbar>

        <TicketsView
          data={tickets}
          loading={ticketsQ.isLoading}
          canW={canW}
          onReprint={(row) => {
            setPrinterChoice("");
            setReprintFor(row);
          }}
          busy={reprint.isPending}
        />

        <PanelFoot>
          <FootSum>
            {tickets
              ? fmt(t.tkSum, {
                  printed: tickets.printed,
                  failed: tickets.failed,
                  dry: tickets.dry,
                })
              : ""}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={setPage}
            per={per}
            perOptions={["25", "50", "100"]}
            onPer={refilter(setPer)}
          />
        </PanelFoot>
      </Panel>

      <Dialog
        open={reprintFor !== null}
        onClose={() => setReprintFor(null)}
        labelledBy="tk-reprint-t"
      >
        <DialogIcon variant="info">
          <Printer />
        </DialogIcon>
        <DialogTitle id="tk-reprint-t">{t.tkReprintT}</DialogTitle>
        <DialogBody>
          {fmt(t.tkReprintB, {
            name: reprintFor?.name ?? reprintFor?.nik ?? "",
          })}
        </DialogBody>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (reprintFor)
              reprint.mutate({ id: reprintFor.id, printerId: printerChoice });
          }}
        >
          <Field
            className="mt-4"
            label={t.cmPrinter}
            htmlFor="tk-reprint-printer"
          >
            <Select
              id="tk-reprint-printer"
              value={printerChoice}
              onChange={(e) => setPrinterChoice(e.target.value)}
            >
              <option value="">
                {t.tkOrigin}
                {reprintFor?.printer ? ` (${reprintFor.printer})` : ""}
              </option>
              {(printersQ.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.machine ?? p.name} — {p.ip}
                </option>
              ))}
            </Select>
          </Field>
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setReprintFor(null)}
            >
              {t.btnCancel}
            </Button>
            <Button type="submit" disabled={reprint.isPending}>
              <Printer />
              {t.tkPrint}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </div>
  );
}

/** What the reprint dialog needs to know about the ticket it was opened for. */
type ReprintTarget = {
  id: string;
  nik: string;
  name: string | null;
  printer: string | null;
};

/**
 * Tickets issued on one date, and the ones still owed.
 *
 * A ticket that failed to print is the only kind nobody can see: the tap was
 * recorded, the person walked away, and without this screen the failure lives
 * in a log. So failures sort first and carry the printer's own reason, and the
 * whole slip can be read here without a printer.
 */
function TicketsView({
  data,
  loading,
  canW,
  onReprint,
  busy,
}: {
  data?: {
    printing: boolean;
    rows: Array<{
      id: string;
      nik: string;
      name: string | null;
      department: string | null;
      shift: "day" | "night";
      role: "standing" | "spare" | null;
      status: "printed" | "failed" | "dry";
      at: string;
      unit: string | null;
      machine: string;
      printer: string | null;
      attempts: number;
      lastError: string | null;
      preview: string;
    }>;
  };
  loading: boolean;
  canW: boolean;
  onReprint: (row: ReprintTarget) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = React.useState<string | null>(null);
  const rows = data?.rows ?? [];

  if (rows.length === 0)
    return (
      <StateBox
        icon={<Printer className="text-(--text-tertiary)" />}
        title={t.tkEmptyT}
        body={loading ? t.cmLoading : t.tkEmptyB}
      />
    );

  /* A failure is the only row that needs somebody to do something. */
  const rank = (s: string) => (s === "failed" ? 0 : s === "dry" ? 1 : 2);
  const sorted = [...rows].sort((a, b) => rank(a.status) - rank(b.status));

  const chip = (status: string) =>
    status === "printed"
      ? {
          label: t.tkStPrinted,
          tone: "bg-[rgba(32,200,120,.12)] text-(--badge-success-text)",
        }
      : status === "failed"
        ? {
            label: t.tkStFailed,
            tone: "bg-[rgba(252,60,59,.12)] text-(--color-danger)",
          }
        : {
            label: t.tkStDry,
            tone: "bg-(--fill-subtle) text-(--text-secondary)",
          };

  return (
    <div className="flex flex-col gap-3 px-4 py-4">
      {data && !data.printing ? (
        <p className="text-sm text-(--text-secondary)">
          {t.tkOffA} <code>TICKET_PRINTING</code> {t.tkOffB}
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t.tkThAt}</TableHead>
              <TableHead>{t.cmNik}</TableHead>
              <TableHead>{t.thNama}</TableHead>
              <TableHead>{t.thDept}</TableHead>
              <TableHead>{t.thType}</TableHead>
              <TableHead>{t.thShift}</TableHead>
              <TableHead>{t.cmUnit}</TableHead>
              <TableHead>{t.thStatus}</TableHead>
              <TableHead>{t.cmPrinter}</TableHead>
              <TableHead style={{ width: 160 }}>{t.tkThAction}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((r) => {
              const c = chip(r.status);
              return (
                <React.Fragment key={r.id}>
                  <TableRow>
                    <TableCell className="font-mono tabular-nums">
                      {r.at.slice(11, 19)}
                    </TableCell>
                    <TableCell className="font-mono tabular-nums">
                      {r.nik}
                    </TableCell>
                    <TableCell>{r.name ?? "—"}</TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {r.department ?? "—"}
                    </TableCell>
                    <TableCell>
                      {/* The words the slip itself carries. A ticket printed
                          before the line existed shows a dash rather than a
                          guess at what it would have said. */}
                      {r.role ? (
                        <Badge
                          variant={r.role === "spare" ? "warning" : "info"}
                        >
                          {r.role === "spare" ? "SPARE" : "TETAP"}
                        </Badge>
                      ) : (
                        <span className="text-(--text-tertiary)">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {r.shift === "night" ? t.shiftNight : t.shiftDay}
                    </TableCell>
                    <TableCell className="font-mono">
                      {/* Most spares hold none, most mornings. */}
                      {r.unit ?? (
                        <span className="text-(--text-tertiary)">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          "rounded-chip px-2 py-0.5 text-[11px] font-semibold",
                          c.tone
                        )}
                      >
                        {c.label}
                      </span>
                      {r.lastError ? (
                        <div className="mt-1 font-mono text-[11px] text-(--text-tertiary)">
                          {r.lastError} · {r.attempts}×
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {r.printer ?? "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button
                          variant="ghost"
                          onClick={() => setOpen(open === r.id ? null : r.id)}
                        >
                          {open === r.id ? t.btnClose : t.tkView}
                        </Button>
                        {/* Every row, not only the failures (owner,
                            2026-09-14). A slip the printer swallowed, one
                            torn on the way out, one an operator lost between
                            the booth and the bus — none of those look like a
                            failure from here, and all of them end with
                            somebody asking for the paper again. */}
                        {canW ? (
                          <Button
                            variant={
                              r.status === "failed" ? "primary" : "ghost"
                            }
                            disabled={busy}
                            onClick={() => onReprint(r)}
                          >
                            {r.status === "dry" ? t.tkPrint : t.tkReprint}
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                  {open === r.id ? (
                    <TableRow>
                      <TableCell colSpan={10}>
                        {/* The slip itself — readable without a printer, which
                            is the only way to review one until there is one. */}
                        <pre className="overflow-x-auto rounded-chip bg-(--fill-subtle) p-3 font-mono text-[12px] leading-relaxed">
                          {r.preview}
                        </pre>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </React.Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
