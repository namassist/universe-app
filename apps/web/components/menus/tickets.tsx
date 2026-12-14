"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Printer, Search } from "lucide-react";

import {
  draftRaw,
  PAGE_SIZES,
  parseFilter,
  TICKET_FILTER_SPEC,
  type PageSize,
  type TicketFilterField,
} from "@universe/contracts";

import { type AccessMode } from "@/lib/access";
import { api, errorMessage } from "@/lib/api";
import { localToday } from "@/lib/employees-filters";
import { menuSections, pillItems } from "@/lib/filters";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import { masterOptionsQueryOptions } from "@/lib/queries/master";
import {
  ticketPrinterOptionsQueryOptions,
  ticketPrintersQueryOptions,
  ticketsKey,
  ticketsQueryOptions,
  type TicketList,
} from "@/lib/queries/tickets";
import {
  ORIGIN_PRINTER,
  printerFromChoice,
  reprintPrinterOptions,
} from "@/lib/reprint-printers";
import { ticketFilterFields } from "@/lib/ticket-filters";
import {
  ticketListState as list,
  ticketQuery,
  type TicketListState,
} from "@/lib/ticket-url-state";
import { cn } from "@/lib/utils";
import { useRole } from "@/components/providers/role-context";
import { AsyncSelect } from "@/components/ui/async-select";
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
import { FilterBar } from "@/components/ui/filter-bar";
import { Pagination } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { SearchInput } from "@/components/ui/search-input";
import { SortHead } from "@/components/ui/sort-head";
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
import { useToast } from "@/components/ui/toast";

/** Long enough not to fire on every keystroke, short enough to feel live. */
const SEARCH_DEBOUNCE_MS = 250;

/**
 * The slips, and the ones still owed.
 *
 * Its own menu rather than a tab on the tap monitor: that screen is read while
 * asking about a tap, this one while asking about a slip. The two questions
 * arrive from different people: a supervisor checking whether somebody tapped,
 * and an operator standing at the booth with an empty hand.
 *
 * The URL is the one source of truth for what the screen shows (ADR-0012,
 * ADR-0013): the server pages and filters the list, and every state change
 * replaces the history entry.
 */
export function TicketsMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const canW = mode === "manage";
  const queryClient = useQueryClient();
  const { scope } = useRole();

  /* Read through the parser the route's prefetch uses, so both build the same
     query key. */
  const searchParams = useSearchParams();
  const state = React.useMemo(() => list.parse(searchParams), [searchParams]);
  const { page, pageSize } = state;

  /* The native `history.replaceState`, which Next syncs into `useSearchParams`
     without a server round trip; `null` state, as Next skips the sync for one
     carrying its own marker. */
  const update = React.useCallback((next: TicketListState) => {
    const qs = list.serialize(next);
    window.history.replaceState(
      null,
      "",
      qs ? `${window.location.pathname}?${qs}` : window.location.pathname
    );
  }, []);

  /* The search box keeps what is typed; only the debounced value reaches the
     URL. `lastQ` tells our own write apart from Back or a link changing `q`. */
  const [qInput, setQInput] = React.useState(state.q);
  const lastQ = React.useRef(state.q);
  React.useEffect(() => {
    if (state.q !== lastQ.current) {
      lastQ.current = state.q;
      setQInput(state.q);
    }
  }, [state.q]);
  React.useEffect(() => {
    const next = qInput.trim();
    if (next === lastQ.current) return;
    const timer = setTimeout(() => {
      lastQ.current = next;
      update(list.withSearch(state, next));
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [qInput, state, update]);

  const ticketsQ = useQuery({
    ...ticketsQueryOptions(ticketQuery(state)),
    placeholderData: keepPreviousData,
  });
  const tickets = ticketsQ.data;
  const total = tickets?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const range = total
    ? `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)}`
    : "0";

  /* A page past the end lands on the new last page; until it does, the
     skeleton stands in for the empty state. */
  const pastEnd =
    !!tickets && !ticketsQ.isPlaceholderData && list.isPastEnd(state, total);
  React.useEffect(() => {
    if (pastEnd) update(list.clampPage(state, total));
  }, [pastEnd, state, total, update]);

  /* The next page is fetched ahead of the click that asks for it. */
  React.useEffect(() => {
    if (ticketsQ.isPlaceholderData || page >= pageCount) return;
    void queryClient.prefetchQuery(
      ticketsQueryOptions(ticketQuery(list.withPage(state, page + 1)))
    );
  }, [queryClient, state, page, pageCount, ticketsQ.isPlaceholderData]);

  /* The filters' choices: the Departemen catalogue's selection list and every
     printer, switched off or not (a slip may sit on one), while the reprint
     dialog reads the active ones (a Tiket user can read all three). A
     department-scoped caller is not offered Departemen. */
  const departmentsQ = useQuery(masterOptionsQueryOptions("departemen"));
  const printersQ = useQuery(ticketPrintersQueryOptions());
  const printerChoicesQ = useQuery(ticketPrinterOptionsQueryOptions());
  const scoped = scope !== "all";
  const filterFields = React.useMemo(
    () =>
      ticketFilterFields(t, {
        today: localToday(),
        scoped,
        choices: {
          department: (departmentsQ.data ?? []).map((d) => ({
            value: d.id,
            label: d.name,
          })),
          printer: (printerChoicesQ.data ?? []).map((p) => ({
            value: p.id,
            label: p.name,
          })),
        },
      }),
    [t, scoped, departmentsQ.data, printerChoicesQ.data]
  );
  /* A scoped account never sees a Departemen pill, even from a hand-edited
     link; the API narrows to its own department regardless. */
  const shownFilters = scoped
    ? Object.fromEntries(
        Object.entries(state.filters).filter(([k]) => k !== "department")
      )
    : state.filters;
  const filterItems = pillItems(filterFields, shownFilters);
  const filterLabels = {
    add: t.fltAdd,
    searchFields: t.fltSearchField,
    other: t.fltOther,
    noField: t.fltNoField,
    clearAll: t.fltClearAll,
    apply: t.fltApply,
    remove: t.fltRemove,
    operator: t.fltOperator,
    value: t.fltValue,
    activeFilters: t.fltActive,
    removeOne: (field: string) => fmt(t.fltRemoveOne, { field }),
    resetOne: (field: string) => fmt(t.fltResetOne, { field }),
    editOne: (field: string) => fmt(t.fltEditOne, { field }),
    choice: {
      searchLabel: t.faSkillSearch,
      clearLabel: t.faSkillClear,
      noMatchLabel: t.faSkillNoMatch,
      closeLabel: t.btnClose,
    },
  };

  /* The list is narrowed by something other than its default day. */
  const date = state.filters.date;
  const narrowed =
    state.q !== "" ||
    state.page > 1 ||
    Object.keys(state.filters).some((k) => k !== "date") ||
    (date !== undefined &&
      !(date.type === "date" && date.operator === "today"));

  /* The ticket a reprint is being asked for, and where it should go. "" is
     the printer the slip first went to; anything else is a printer chosen
     because that one is dead (owner, 2026-10-10). */
  const [reprintFor, setReprintFor] = React.useState<ReprintTarget | null>(
    null
  );
  const [printerChoice, setPrinterChoice] = React.useState("");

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
      await queryClient.invalidateQueries({ queryKey: ticketsKey });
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
        <FilterBar
          fields={filterFields}
          menu={(q) => menuSections(filterFields, state.filters, q)}
          items={filterItems}
          labels={filterLabels}
          onApply={(key, draft) => {
            const field = filterFields.find((f) => f.key === key);
            if (!field) return;
            const next = parseFilter(
              field.type,
              draftRaw(draft.operator, draft.value),
              TICKET_FILTER_SPEC[key as TicketFilterField]
            );
            if (next) update(list.withFilter(state, key, next));
          }}
          onRemove={(key) => update(list.withoutFilter(state, key))}
          onClear={() => update(list.withoutFilters(state))}
          search={
            <SearchInput
              className="w-[280px] max-sm:w-full"
              placeholder={t.tkSearchPh}
              aria-label={t.tkSearchAria}
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              onClear={() => {
                lastQ.current = "";
                setQInput("");
                update(list.withSearch(state, ""));
              }}
              clearLabel={t.clearSearch}
            />
          }
        />

        {ticketsQ.isPending || pastEnd ? (
          <TableSkeleton rows={8} />
        ) : ticketsQ.isError ? (
          <StateBox
            icon={<Search className="text-primary-bright" />}
            title={t.tkFailed}
            body={errorMessage(ticketsQ.error, t.tkFailed)}
          />
        ) : (
          <TicketsView
            data={tickets}
            narrowed={narrowed}
            state={state}
            canW={canW}
            onSort={(column) => update(list.withSort(state, column))}
            onReset={() => {
              lastQ.current = "";
              setQInput("");
              update(list.resetView(state));
            }}
            onReprint={(row) => {
              setPrinterChoice("");
              setReprintFor(row);
            }}
            busy={reprint.isPending}
          />
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{range}</b> {t.attSumB} <b>{total}</b> {t.tkSumRows}
            {tickets
              ? ` · ${fmt(t.tkSum, {
                  printed: tickets.printed,
                  failed: tickets.failed,
                  dry: tickets.dry,
                })}`
              : ""}
          </FootSum>
          <Pagination
            page={page}
            pageCount={pageCount}
            onPage={(next) => update(list.withPage(state, next))}
            per={String(pageSize)}
            perOptions={PAGE_SIZES.map(String)}
            onPer={(next) =>
              update(list.withPageSize(state, Number(next) as PageSize))
            }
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
            <AsyncSelect
              id="tk-reprint-printer"
              value={printerChoice || ORIGIN_PRINTER}
              options={reprintPrinterOptions(
                printersQ.data ?? [],
                t.tkOrigin,
                reprintFor?.printer ?? null
              )}
              onChange={(o) =>
                setPrinterChoice(printerFromChoice(o?.value ?? ORIGIN_PRINTER))
              }
            />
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
 * A page of slips, and the ones still owed.
 *
 * A ticket that failed to print is the only kind nobody can see: the tap was
 * recorded, the person walked away, and without this screen the failure lives
 * in a log. So the server's default order puts failures first, and each carries
 * the printer's own reason; the whole slip can be read here without a printer.
 */
function TicketsView({
  data,
  narrowed,
  state,
  canW,
  onSort,
  onReset,
  onReprint,
  busy,
}: {
  data?: TicketList;
  narrowed: boolean;
  state: TicketListState;
  canW: boolean;
  onSort: (column: string) => void;
  onReset: () => void;
  onReprint: (row: ReprintTarget) => void;
  busy: boolean;
}) {
  const { t, lang } = useI18n();
  const [open, setOpen] = React.useState<string | null>(null);
  const rows = data?.rows ?? [];

  const loc = lang === "en" ? "en-GB" : "id-ID";
  const dLabel = (iso: string) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(loc, {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  if (rows.length === 0)
    return narrowed ? (
      <StateBox
        icon={<Search className="text-primary-bright" />}
        title={t.noResTitle}
        body={t.tkNoMatchB}
      >
        <Button variant="secondary" className="mx-auto" onClick={onReset}>
          {t.empResetF}
        </Button>
      </StateBox>
    ) : (
      <StateBox
        icon={<Printer className="text-(--text-tertiary)" />}
        title={t.tkEmptyT}
        body={t.tkEmptyB}
      />
    );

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
              <SortHead
                label={t.tkThAt}
                column="at"
                sort={state.sort}
                onSort={onSort}
              />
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
            {rows.map((r) => {
              const c = chip(r.status);
              return (
                <React.Fragment key={r.id}>
                  <TableRow>
                    {/* The day under the time: a list can span days, and a
                        column of its own would squeeze the rest. */}
                    <TableCell className="font-mono tabular-nums">
                      {r.at.slice(11, 19)}
                      <span className="block text-xs whitespace-nowrap text-(--text-tertiary)">
                        {dLabel(r.date)}
                      </span>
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
