"use client";

import * as React from "react";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Fingerprint, Play, Square } from "lucide-react";

import { type AccessMode } from "@/lib/access";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { fmt, menuLabel, useI18n } from "@/lib/i18n";
import { masterQueryOptions } from "@/lib/queries/master";
import {
  deviceStatusQueryOptions,
  liveLogKey,
  liveLogQueryOptions,
  tapMonitorQueryOptions,
  type TapQuery,
} from "@/lib/queries/monitoring-tap";
import { siteDay } from "@/lib/site-clock";
import {
  canClear,
  clearFilters,
  type Filter,
  type FilterField,
} from "@/lib/table-filter";
import {
  filtersToQuery,
  queryToParams,
  type QuerySpecs,
} from "@/lib/table-filter-query";
import { useUrlFilters } from "@/lib/use-url-filters";
import { useUrlTab } from "@/lib/use-url-tab";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Pagination, usePageFor } from "@/components/ui/pagination";
import { FootSum, PageTitle, Panel, PanelFoot } from "@/components/ui/panel";
import { Segmented, SegmentedButton } from "@/components/ui/segmented";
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
import {
  TableToolbar,
  ToolbarActions,
  ToolbarExport,
  ToolbarFilters,
} from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

/**
 * Which API parameter each toolbar field speaks
 * (`apps/api/docs/table-filter-api.md` §2.6).
 */
const TAP_QUERY: QuerySpecs = {
  date: { kind: "day", param: "date" },
  q: { kind: "search" },
  department: {
    kind: "list",
    param: "departmentId",
    uuid: true,
    emptyParam: "departmentEmpty",
  },
  direction: {
    kind: "pair",
    param: "direction",
    values: { in: "in", out: "out" },
  },
  machine: { kind: "list", param: "ip" },
};

/** The views, in the `view` parameter so a copied link opens on the same one. */
const VIEWS = ["taps", "devices", "live"] as const;

/** The one field the machines view reads: its counts are of a day too. */
const DAY_ONLY = new Set(["date"]);

/**
 * Every tap, as the machines recorded it.
 *
 * The Attendance screen answers "when did he arrive" with one row a person.
 * This shows the working behind it — the same person tapping twice, or at two
 * machines, or a minute after the deadline — which is the question a
 * supervisor used to have to take to another team.
 *
 * Read-only by construction: taps are what the machines said, and the reading
 * derived from them is rebuilt rather than edited. Three days, which is what
 * we keep; the machines hold months and remain the archive.
 */
export function MonitoringTapMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [per, setPer] = React.useState("50");
  const [view, setView] = useUrlTab("view", VIEWS, "taps");
  const canW = mode === "manage";
  const queryClient = useQueryClient();

  /* The site's day, not UTC's: before 08:00 WITA those differ. Read once, so
     midnight does not move a list somebody is reading. */
  const [today] = React.useState(siteDay);

  /* The machines, from this menu's own status endpoint, so choosing one needs
     no grant on the machine register. Polled only while its tab is open: it
     is the one view whose value is entirely in being current. */
  const [machineDay, setMachineDay] = React.useState(today);
  const devicesQ = useQuery({
    ...deviceStatusQueryOptions(machineDay),
    refetchInterval: view === "devices" ? 10_000 : false,
    /* Another day's machines stay while this one's load, so a machine chip
       keeps its name rather than showing its address for a moment. */
    placeholderData: keepPreviousData,
  });
  const devices = devicesQ.data;

  /* Read from the catalogue; a role without it gets no department field
     rather than one with nothing to choose. */
  const departments = useQuery(masterQueryOptions("departemen", true));

  const fields = React.useMemo<FilterField[]>(
    () => [
      /* Always one day; removing the chip goes back to today. */
      {
        key: "date",
        label: t.lblDate,
        type: "date",
        mode: "day",
        max: today,
        required: true,
        default: {
          key: "date",
          op: "range",
          value: { from: today, to: today },
        },
      },
      {
        key: "q",
        label: t.ttSearchField,
        type: "text",
        ops: ["contains", "ncontains"],
        placeholder: t.mtSearchPh,
      },
      /* Empty for a NIK the register does not know. */
      {
        key: "department",
        label: t.thDept,
        type: "multi",
        nullable: true,
        hidden: !departments.data?.length,
        options: (departments.data ?? []).map((d) => ({
          value: d.id,
          label: d.name,
        })),
      },
      {
        key: "direction",
        label: t.mtDirection,
        type: "multi",
        options: [
          { value: "in", label: t.mtIn },
          { value: "out", label: t.mtOut },
        ],
      },
      /* Asked for by address, which is what a tap records. */
      {
        key: "machine",
        label: t.cmMachine,
        type: "multi",
        options: (devices?.rows ?? []).map((m) => ({
          value: m.ip,
          label: m.name,
        })),
      },
    ],
    [t, today, departments.data, devices?.rows]
  );
  const [filters, setFilters] = useUrlFilters(fields);

  const filtered = filtersToQuery(filters, TAP_QUERY);
  /* Paged by the API: a muster day is thousands of taps. Another filter or page size is
     another result set, which starts at page 1 however it came about. */
  const [page, setPage] = usePageFor(`${JSON.stringify(filtered)}|${per}`);
  const query = filtered
    ? ({ ...filtered, page, pageSize: Number(per) } as TapQuery)
    : null;

  /* The day the machines view counts taps for follows the date chip. */
  /* Read off the date chip itself, not the query: a filter nothing can match
     (`filtered` null) on the taps view says nothing about the day. */
  const dateFilter = filters.find((f) => f.key === "date");
  const day =
    dateFilter?.op === "range" ? (dateFilter.value.from ?? today) : today;
  if (day !== machineDay) setMachineDay(day);

  /* The machines view holds only the date; the other filters wait, untouched,
     for the taps view. */
  const shownFields =
    view === "taps" ? fields : fields.filter((f) => DAY_ONLY.has(f.key));
  const shownFilters =
    view === "taps" ? filters : filters.filter((f) => DAY_ONLY.has(f.key));
  const setShownFilters = (next: readonly Filter[]) =>
    setFilters(
      view === "taps"
        ? next
        : [...next, ...filters.filter((f) => !DAY_ONLY.has(f.key))]
    );

  /* The previous page stays on screen while the next loads, rather than the
     table blinking empty on every turn and every refresh. A department in
     the URL is checked against the catalogue first. */
  const listQ = useQuery({
    ...tapMonitorQueryOptions(query),
    placeholderData: keepPreviousData,
    enabled: !departments.isPending,
  });
  const data = listQ.data;
  const rows = data?.rows ?? [];
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / Number(per)));

  /* Only while the tab is open: a held socket is not something to keep warm
     in the background. */
  const liveQ = useQuery({
    ...liveLogQueryOptions(),
    enabled: view === "live",
  });
  const live = liveQ.data;
  const refreshLive = () =>
    queryClient.invalidateQueries({ queryKey: liveLogKey });

  const startListen = useMutation({
    mutationFn: async (machineId: string) => {
      const result = await api.v1["monitoring-tap"].live.start.post({
        machineId,
      });
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (session) => {
      await refreshLive();
      pushToast("success", t.mtListening, session.name);
    },
    onError: (error) =>
      pushToast("error", t.mtListenFail, errorMessage(error, t.mtFailed)),
  });

  const stopListen = useMutation({
    mutationFn: async (ip: string) => {
      const result = await api.v1["monitoring-tap"].live.stop.post({ ip });
      if (result.error) throw result.error;
    },
    onSuccess: async () => {
      await refreshLive();
      pushToast("success", t.mtStopped, t.mtSessionClosed);
    },
    onError: (error) =>
      pushToast("error", t.mtStopFail, errorMessage(error, t.mtFailed)),
  });

  const [exporting, setExporting] = React.useState(false);

  async function exportExcel() {
    if (!filtered) return;
    setExporting(true);
    try {
      /* The rows the filters leave, every page of them (§1.3). */
      const params = queryToParams(filtered);
      /* fetchBlob, not Eden — Treaty decodes an unrecognised body as text and
         mangles the workbook past recovery (lib/api.ts). */
      const blob = await fetchBlob(`/v1/monitoring-tap/export?${params}`);
      const url = URL.createObjectURL(blob);
      const name = `tap-${day}.xlsx`;
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
      pushToast(
        "success",
        t.cmExport,
        fmt(t.mtExportDone, { name, n: data?.total ?? rows.length })
      );
    } catch (error) {
      pushToast(
        "error",
        t.cmExport,
        error instanceof Error ? error.message : t.mtDownloadFail
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Beside the title, not in the toolbar: it picks the table, and the
          toolbar holds what narrows it. */}
      <PageTitle title={menuLabel(t, "monitoring-tap")} sub={t.mtSub}>
        <Segmented role="group" aria-label={t.mtView}>
          <SegmentedButton
            active={view === "taps"}
            onClick={() => setView("taps")}
          >
            {t.mtRawTaps}
          </SegmentedButton>
          {/* Not a report but an instrument: it answers "is anything down
              right now", which is only worth asking while a muster runs. */}
          <SegmentedButton
            active={view === "devices"}
            onClick={() => setView("devices")}
          >
            {t.mtDevices}
          </SegmentedButton>
          {/* A testing instrument: it holds a socket open, so it lives
              behind its own tab rather than on by default. */}
          <SegmentedButton
            active={view === "live"}
            onClick={() => setView("live")}
          >
            {t.cmLive}
          </SegmentedButton>
        </Segmented>
      </PageTitle>

      <Panel>
        {/* The live log is not a day's list: nothing to filter, nothing to
            export, so no toolbar at all. */}
        {view !== "live" ? (
          <TableToolbar>
            <ToolbarFilters
              fields={shownFields}
              value={shownFilters}
              onChange={setShownFilters}
              today={today}
            />
            {view === "taps" ? (
              <ToolbarActions>
                {/* Every filtered tap, not the page on screen. */}
                <ToolbarExport
                  rows={data?.total ?? 0}
                  formats={["xlsx"]}
                  busy={exporting}
                  onExport={exportExcel}
                />
              </ToolbarActions>
            ) : null}
          </TableToolbar>
        ) : null}

        {view === "live" ? (
          <LiveView
            data={live}
            loading={liveQ.isLoading}
            canW={canW}
            onStart={(id) => startListen.mutate(id)}
            onStop={(ip) => stopListen.mutate(ip)}
            busy={startListen.isPending || stopListen.isPending}
          />
        ) : view === "devices" ? (
          <DevicesView data={devices} loading={devicesQ.isLoading} />
        ) : rows.length === 0 ? (
          <StateBox
            icon={<Fingerprint className="text-(--text-tertiary)" />}
            title={t.mtEmptyT}
            body={listQ.isLoading ? t.cmLoading : t.mtEmptyB}
          >
            {!listQ.isLoading && canClear(fields, filters) ? (
              <Button
                variant="secondary"
                className="mx-auto"
                onClick={() => setFilters(clearFilters(fields))}
              >
                {t.ttClearAllFilters}
              </Button>
            ) : null}
          </StateBox>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.cmTime}</TableHead>
                <TableHead>{t.cmNik}</TableHead>
                <TableHead>{t.thNama}</TableHead>
                <TableHead>{t.thDept}</TableHead>
                <TableHead>{t.mtDirection}</TableHead>
                <TableHead>{t.cmMachine}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.ip}-${r.nik}-${r.at}`}>
                  {/* The clock, not the date: every row on this screen is the
                      same day, and repeating it costs the column that matters. */}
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
                    <span
                      className={cn(
                        "rounded-chip px-2 py-0.5 text-[11px] font-semibold",
                        r.direction === "in"
                          ? "bg-[rgba(32,200,120,.12)] text-(--badge-success-text)"
                          : "bg-[rgba(240,160,32,.12)] text-(--badge-warning-text)"
                      )}
                    >
                      {r.direction === "in" ? t.mtIn : t.mtOut}
                    </span>
                  </TableCell>
                  <TableCell className="text-(--text-secondary)">
                    {r.machine}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <PanelFoot>
          {/* Counted over the whole day rather than the page, so searching does
              not appear to change how busy the morning was. */}
          <FootSum>
            {view === "live"
              ? live
                ? fmt(t.mtLiveSum, {
                    sessions: live.sessions.length,
                    rows: live.rows.length,
                  })
                : ""
              : view === "devices"
                ? devices
                  ? fmt(t.mtDevSum, {
                      answering: devices.answering,
                      silent: devices.silent,
                    }) +
                    " " +
                    (devices.lastContact
                      ? fmt(t.mtLastContact, { at: devices.lastContact })
                      : t.mtNoContact)
                  : ""
                : data
                  ? fmt(t.mtTapSum, {
                      taps: data.taps,
                      people: data.people,
                      machines: data.machines,
                    })
                  : ""}
          </FootSum>
          {view === "taps" ? (
            <Pagination
              page={page}
              pageCount={pageCount}
              onPage={setPage}
              per={per}
              perOptions={["25", "50", "100"]}
              onPer={setPer}
            />
          ) : null}
        </PanelFoot>
      </Panel>
    </div>
  );
}

/**
 * Every active machine and how the collector last found it.
 *
 * Until this existed the answer lived in `device_requests`, a table written on
 * every call and read by nobody without a psql prompt. That is the wrong shape
 * for the question: when a machine goes quiet during a muster the person who
 * needs to know is standing in the yard.
 *
 * Ordered with the ones in trouble first, because a screen read under time
 * pressure should not need sorting.
 */
function DevicesView({
  data,
  loading,
}: {
  data?: {
    rows: Array<{
      ip: string;
      name: string;
      active: boolean;
      records: number | null;
      lastSeen: string | null;
      lastError: string | null;
      ok: number;
      failed: number;
      taps: number;
    }>;
  };
  loading: boolean;
}) {
  const { t } = useI18n();
  const rows = data?.rows ?? [];
  if (rows.length === 0)
    return (
      <StateBox
        icon={<Fingerprint className="text-(--text-tertiary)" />}
        title={t.mtNoMachinesT}
        body={loading ? t.cmLoading : t.mtNoMachinesB}
      />
    );

  /* Only active machines are listed, and each is collected from. One that
     never answered outranks one that answered and then failed: the first
     means nobody's taps are being read at all. */
  const rank = (r: (typeof rows)[number]) =>
    r.lastSeen === null ? 0 : r.lastError ? 1 : 2;
  const sorted = [...rows].sort((a, b) => rank(a) - rank(b));

  const chip = (r: (typeof rows)[number]) => {
    if (r.lastSeen === null)
      return {
        label: t.mtSilent,
        tone: "bg-[rgba(252,60,59,.12)] text-(--color-danger)",
      };
    if (r.lastError)
      return {
        label: t.mtFailedOnce,
        tone: "bg-[rgba(240,160,32,.12)] text-(--badge-warning-text)",
      };
    return {
      label: t.mtAnswering,
      tone: "bg-[rgba(32,200,120,.12)] text-(--badge-success-text)",
    };
  };

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t.cmMachine}</TableHead>
          <TableHead>{t.thStatus}</TableHead>
          <TableHead>{t.mtMemory}</TableHead>
          <TableHead>{t.mtLastContactTh}</TableHead>
          <TableHead>{t.mtTapsToday}</TableHead>
          <TableHead>{t.mtRequests}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((r) => {
          const c = chip(r);
          return (
            <TableRow key={r.ip}>
              <TableCell>
                <div>{r.name}</div>
                <div className="font-mono text-[11px] text-(--text-tertiary)">
                  {r.ip}
                </div>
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
                {/* The reason verbatim from the log — EHOSTUNREACH reads very
                    differently from "the machine is off". */}
                {r.lastError ? (
                  <div className="mt-1 font-mono text-[11px] text-(--text-tertiary)">
                    {r.lastError}
                  </div>
                ) : null}
              </TableCell>
              <TableCell className="font-mono tabular-nums">
                {r.records === null ? "—" : r.records.toLocaleString("id-ID")}
              </TableCell>
              <TableCell className="font-mono tabular-nums">
                {r.lastSeen ?? "—"}
              </TableCell>
              <TableCell className="font-mono tabular-nums">{r.taps}</TableCell>
              <TableCell className="font-mono text-(--text-secondary) tabular-nums">
                {fmt(t.mtOkCount, { n: r.ok })}
                {r.failed > 0 ? ` ${fmt(t.mtFailCount, { n: r.failed })}` : ""}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

/**
 * Taps as they arrive, and who is holding a socket open.
 *
 * A testing instrument, not a report: it exists to answer "does the machine
 * push, and how fast" with something a person can watch, rather than with a
 * terminal only one of us can read.
 *
 * Only machines flagged "Universe only" are offered. The server refuses the
 * rest outright — listening enables the device, and the production machines
 * are ShiftCorner's.
 */
function LiveView({
  data,
  loading,
  canW,
  onStart,
  onStop,
  busy,
}: {
  data?: {
    sessions: Array<{
      machineId: string;
      ip: string;
      name: string;
      source: "manual" | "schedule";
      startedBy: string | null;
      startedAt: string;
      taps: number;
    }>;
    machines: Array<{
      id: string;
      name: string;
      ip: string;
      listening: boolean;
    }>;
    rows: Array<{
      nik: string;
      name: string | null;
      at: string;
      receivedAt: string;
      machine: string;
    }>;
  };
  loading: boolean;
  canW: boolean;
  onStart: (machineId: string) => void;
  onStop: (ip: string) => void;
  busy: boolean;
}) {
  const { t } = useI18n();
  const [picked, setPicked] = React.useState("");
  const free = (data?.machines ?? []).filter((m) => !m.listening);

  /*
   * The moment we received it, in the reader's own clock.
   *
   * The API sends an instant (ISO, therefore UTC), and slicing the string
   * showed 13:53 beside a machine clock reading 21:53 — eight hours apart on a
   * screen whose whole job is comparing those two numbers. The arithmetic was
   * right all along; only this was wrong.
   */
  const clockOf = (iso: string) => {
    const at = new Date(iso);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${two(at.getHours())}:${two(at.getMinutes())}:${two(at.getSeconds())}`;
  };

  /* The gap between the machine's own clock and our receipt — the number this
     whole milestone exists to produce. Both are read as local time: `at` is
     the machine's wall clock, and it keeps the same zone we run in. */
  const lag = (at: string, receivedAt: string) => {
    const tapped = new Date(at.replace(" ", "T")).getTime();
    const got = new Date(receivedAt).getTime();
    if (Number.isNaN(tapped) || Number.isNaN(got)) return null;
    return Math.round((got - tapped) / 1000);
  };

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      {canW ? (
        <div className="flex flex-wrap items-end gap-3">
          <Select
            wrapperClassName="w-[280px]"
            aria-label={t.cmMachine}
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
          >
            <option value="">{t.mtPickMachine}</option>
            {free.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} — {m.ip}
              </option>
            ))}
          </Select>
          <Button disabled={!picked || busy} onClick={() => onStart(picked)}>
            <Play />
            {t.mtStart}
          </Button>
        </div>
      ) : null}

      {data?.sessions.length ? (
        <div className="flex flex-col gap-2">
          {data.sessions.map((s) => (
            <div
              key={s.ip}
              className="flex flex-wrap items-center justify-between gap-3 rounded-chip border border-(--rule) px-3 py-2"
            >
              <div>
                <div className="font-semibold">{s.name}</div>
                {/* Who and since when, so a forgotten session has a name
                    against it — it runs until somebody stops it. */}
                <div className="font-mono text-[11px] text-(--text-tertiary)">
                  {s.ip} · {s.source === "manual" ? t.mtManual : t.mtScheduled}
                  {s.startedBy ? ` · ${s.startedBy}` : ""} · {t.mtSince}{" "}
                  {clockOf(s.startedAt)} · {fmt(t.mtTapN, { n: s.taps })}
                </div>
              </div>
              {canW ? (
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => onStop(s.ip)}
                >
                  <Square />
                  {t.mtStop}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <StateBox
          icon={<Fingerprint className="text-(--text-tertiary)" />}
          title={t.mtNoSessionT}
          body={loading ? t.cmLoading : t.mtNoSessionB}
        />
      )}

      {data?.rows.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t.mtMachineClock}</TableHead>
              <TableHead>{t.mtReceived}</TableHead>
              <TableHead>{t.mtLag}</TableHead>
              <TableHead>{t.cmNik}</TableHead>
              <TableHead>{t.thNama}</TableHead>
              <TableHead>{t.cmMachine}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((r) => {
              const seconds = lag(r.at, r.receivedAt);
              return (
                <TableRow key={`${r.nik}-${r.at}-${r.machine}`}>
                  <TableCell className="font-mono tabular-nums">
                    {r.at.slice(11, 19)}
                  </TableCell>
                  <TableCell className="font-mono tabular-nums">
                    {clockOf(r.receivedAt)}
                  </TableCell>
                  <TableCell className="font-mono tabular-nums">
                    {seconds === null ? "—" : fmt(t.mtSeconds, { n: seconds })}
                  </TableCell>
                  <TableCell className="font-mono tabular-nums">
                    {r.nik}
                  </TableCell>
                  <TableCell>{r.name ?? "—"}</TableCell>
                  <TableCell className="text-(--text-secondary)">
                    {r.machine}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : null}
    </div>
  );
}
