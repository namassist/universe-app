"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Search, Trash2, Upload } from "lucide-react";

import type { AccessMode } from "@/lib/access";
import { api, errorMessage, fetchBlob } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { masterQueryOptions, type MasterRecord } from "@/lib/queries/master";
import {
  unitsQueryOptions,
  type UnitQuery,
  type UnitRow,
} from "@/lib/queries/units";
import { siteDay } from "@/lib/site-clock";
import type { Filter, FilterField } from "@/lib/table-filter";
import {
  filtersToQuery,
  queryToParams,
  type QuerySpecs,
} from "@/lib/table-filter-query";
import { useUrlFilters } from "@/lib/use-url-filters";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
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
import {
  TableToolbar,
  ToolbarActions,
  ToolbarExport,
  ToolbarFilters,
} from "@/components/ui/table-toolbar";
import { useToast } from "@/components/ui/toast";

/** Matches `maxItems` on the bulk-delete route. */
const BULK_CHUNK = 200;

/**
 * Which API parameter each toolbar field speaks
 * (`apps/api/docs/table-filter-api.md` §2.2). "No department" — a company-wide
 * asset — is the department's `kosong`.
 */
const UNIT_QUERY: QuerySpecs = {
  q: { kind: "search" },
  department: {
    kind: "list",
    param: "departmentId",
    uuid: true,
    emptyParam: "departmentEmpty",
  },
  class: { kind: "list", param: "classId", uuid: true },
  type: { kind: "list", param: "typeId", uuid: true },
  model: { kind: "list", param: "modelId", uuid: true },
  brand: { kind: "list", param: "brandId", uuid: true },
  simperCode: {
    kind: "list",
    param: "simperCodeId",
    uuid: true,
    emptyParam: "simperCodeEmpty",
  },
  status: { kind: "pair", param: "active", values: { on: true, off: false } },
  ftw: { kind: "pair", param: "ftw", values: { ftw: true, non: false } },
};

/** A catalogue's active rows as a filter's choices. */
const choices = (rows: readonly MasterRecord[] | undefined) =>
  (rows ?? []).map((r) => ({ value: r.id, label: r.name }));

/**
 * The unit registry.
 *
 * The Table Toolbar's filters are served by the API rather than applied to a
 * full list here: the search has to reach the *joined* catalogue names, which
 * the browser has no index for, and the registry is five hundred to a
 * thousand rows at the site's real size. They live in the URL, so a filtered
 * view is a link.
 *
 * The import is the real preview-then-commit flow now, sharing its results
 * presentation with the account and roster imports. What used to be here was a
 * progress bar counting up on a timer with no file behind it.
 */
export function DatabaseUnitMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const router = useRouter();
  const base = `/database-unit`;
  const canW = mode === "manage";

  const [delTarget, setDelTarget] = React.useState<UnitRow | null>(null);

  /**
   * Selection is a set of codes, not of rows: the list refetches after every
   * write and on every filter change, and holding row objects would keep a tick
   * attached to a stale copy of a unit.
   *
   * Codes rather than ids because that is what the unit API addresses a unit by
   * — the same key the single delete uses.
   */
  const [sel, setSel] = React.useState<ReadonlySet<string>>(() => new Set());
  const [bulkOpen, setBulkOpen] = React.useState(false);

  // Active rows only — a retired catalogue entry is not something anyone is
  // filtering for, and the units holding it still show its name in their own
  // column. Read from the catalogues, as the department list always was.
  const departments = useQuery(masterQueryOptions("departemen", true));
  const classes = useQuery(masterQueryOptions("kelas-unit", true));
  const types = useQuery(masterQueryOptions("jenis-unit", true));
  const models = useQuery(masterQueryOptions("model-unit", true));
  const brands = useQuery(masterQueryOptions("merk-unit", true));
  const simperCodes = useQuery(masterQueryOptions("kode-simper", true));
  const catalogues = [departments, classes, types, models, brands, simperCodes];
  /* A choice in the URL is checked against its field's options, so the list
     waits for them rather than asking once unfiltered and again filtered. */
  const optionsSettled = catalogues.every((c) => !c.isPending);

  const fields = React.useMemo<FilterField[]>(
    () => [
      {
        key: "q",
        label: t.ttSearchField,
        type: "text",
        ops: ["contains", "ncontains"],
        placeholder: t.searchUnit,
      },
      {
        key: "department",
        label: t.thDept,
        type: "multi",
        nullable: true,
        options: choices(departments.data),
      },
      {
        key: "class",
        label: t.unClass,
        type: "multi",
        options: choices(classes.data),
      },
      {
        key: "type",
        label: t.unType,
        type: "multi",
        options: choices(types.data),
      },
      {
        key: "model",
        label: t.unModel,
        type: "multi",
        options: choices(models.data),
      },
      {
        key: "brand",
        label: t.unBrand,
        type: "multi",
        options: choices(brands.data),
      },
      {
        key: "simperCode",
        label: t.unSimperCode,
        type: "multi",
        nullable: true,
        options: choices(simperCodes.data),
      },
      {
        key: "status",
        label: t.thStatus,
        type: "multi",
        options: [
          { value: "on", label: t.stAktif },
          { value: "off", label: t.stNonaktif },
        ],
      },
      {
        key: "ftw",
        label: t.cmFtw,
        type: "multi",
        options: [
          { value: "ftw", label: t.cmFtw },
          { value: "non", label: t.cmNonFtw },
        ],
      },
    ],
    [
      t,
      departments.data,
      classes.data,
      types.data,
      models.data,
      brands.data,
      simperCodes.data,
    ]
  );
  const [filters, setUrlFilters] = useUrlFilters(fields);
  const query = filtersToQuery(filters, UNIT_QUERY) as UnitQuery | null;

  const unitsQ = useQuery({
    ...unitsQueryOptions(query),
    enabled: optionsSettled,
  });
  const rows = React.useMemo(() => unitsQ.data ?? [], [unitsQ.data]);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["units"] });

  const del = useMutation({
    mutationFn: async (unit: UnitRow) => {
      const { error } = await api.v1.units({ code: unit.code }).delete();
      if (error) throw error;
    },
    onSuccess: async (_d, unit) => {
      await invalidate();
      pushToast("success", t.mdDelToastT, unit.code);
      setDelTarget(null);
      setSel((prev) => {
        if (!prev.has(unit.code)) return prev;
        const next = new Set(prev);
        next.delete(unit.code);
        return next;
      });
    },
    // A unit with a bus schedule is refused with 409 and the API's wording.
    onError: (error) =>
      pushToast("error", t.udbDelT, errorMessage(error, t.loginErr)),
  });

  const bulkDel = useMutation({
    /** Chunked to the endpoint's own `maxItems`, as the master lists are. */
    mutationFn: async (codes: string[]) => {
      let deleted = 0;
      const blocked: { code: string; reason: string }[] = [];
      for (let i = 0; i < codes.length; i += BULK_CHUNK) {
        const result = await api.v1.units["bulk-delete"].post({
          codes: codes.slice(i, i + BULK_CHUNK),
        });
        if (result.error) throw result.error;
        deleted += result.data.deleted;
        blocked.push(...result.data.blocked);
      }
      return { deleted, blocked };
    },
    onSuccess: (result) => {
      setBulkOpen(false);
      // The refused units stay ticked — they are still in the table, and that
      // is what shows *which* ones need their bus schedule removed first.
      setSel(new Set(result.blocked.map((b) => b.code)));

      const shown = result.blocked.slice(0, 5).map((b) => b.code);
      const held = `${result.blocked.length} ${t.udbBulkHeld} ${shown.join(", ")}${
        result.blocked.length > shown.length ? ", …" : ""
      }`;

      if (!result.blocked.length)
        pushToast("success", t.mdDelToastT, `${result.deleted} ${t.udbSumB}`);
      else if (result.deleted)
        pushToast(
          "info",
          t.mdBulkPartT,
          `${result.deleted} ${t.udbSumB} — ${held}`
        );
      else pushToast("error", t.mdBulkNoneT, held);
    },
    onError: (error) =>
      pushToast("error", t.mdBulkDel, errorMessage(error, t.loginErr)),
    // A chunk that throws may have been preceded by chunks that landed.
    onSettled: () => invalidate(),
  });

  async function exportSheet() {
    try {
      // fetchBlob, not Eden — Treaty decodes an unrecognised body as text and
      // mangles the workbook past recovery (lib/api.ts).
      // The rows the filters leave, as the list shows them (§1.3).
      const params = query ? queryToParams(query).toString() : "";
      const blob = await fetchBlob(
        `/v1/units/export${params ? `?${params}` : ""}`
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "database_unit.xlsx";
      a.click();
      URL.revokeObjectURL(url);
      pushToast("success", t.toastExportT, "database_unit.xlsx");
    } catch (error) {
      pushToast(
        "error",
        t.toastExportT,
        error instanceof Error ? error.message : t.loginErr
      );
    }
  }

  const pg = usePagination(rows);

  /* A new result set starts on its first page. */
  function setFilters(next: readonly Filter[]) {
    setUrlFilters(next);
    pg.setPage(1);
  }

  // Resolved against the loaded list, so a code left over from a previous
  // filter never reaches the request.
  const selectedRows = rows.filter((r) => sel.has(r.code));

  // The header checkbox governs the page, not the whole filtered set: ticking
  // one box and silently arming a delete over rows on four other pages is the
  // kind of help nobody asks for. Selections still accumulate across pages.
  const pageCodes = pg.rows.map((r) => r.code);
  const allPageSel = pageCodes.length > 0 && pageCodes.every((c) => sel.has(c));
  const somePageSel = pageCodes.some((c) => sel.has(c));

  function toggleRow(code: string) {
    setSel((prev) => {
      const next = new Set(prev);
      if (!next.delete(code)) next.add(code);
      return next;
    });
  }
  function togglePage() {
    setSel((prev) => {
      const next = new Set(prev);
      for (const c of pageCodes) {
        if (allPageSel) next.delete(c);
        else next.add(c);
      }
      return next;
    });
  }

  const heads: { label: string; style?: React.CSSProperties }[] = [
    { label: t.thUnitCode },
    { label: t.unClass },
    { label: t.unType },
    { label: t.unModel },
    { label: t.unBrand },
    { label: t.unSimperCode },
    { label: t.thDept },
    { label: t.unSerial },
    { label: t.unEngine },
    { label: t.unDesc },
    { label: t.thStatus },
    { label: t.cmFtw },
    { label: t.thAct, style: { width: 110 } },
  ];

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.navUnitDb} sub={t.udbSub}>
        {canW ? (
          <Button onClick={() => router.push(`${base}/new`)}>
            <Plus />
            {t.udbAdd}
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
          <ToolbarActions>
            {/* First in a right-aligned row, so the controls after it keep
                their place when a selection appears and disappears. */}
            {canW && selectedRows.length ? (
              <Button variant="destructive" onClick={() => setBulkOpen(true)}>
                <Trash2 />
                {t.mdBulkDel} ({selectedRows.length})
              </Button>
            ) : null}
            {/* A page of its own, as the account import is: the flow carries
                two tables and should not push this list off the screen. */}
            {canW ? (
              <Button
                variant="secondary"
                onClick={() => router.push(`${base}/import`)}
              >
                <Upload />
                {t.udbImport}
              </Button>
            ) : null}
            <ToolbarExport
              rows={rows.length}
              formats={["xlsx"]}
              onExport={exportSheet}
            />
          </ToolbarActions>
        </TableToolbar>

        {unitsQ.isPending || !optionsSettled ? (
          <TableSkeleton rows={8} />
        ) : pg.rows.length ? (
          <div className="overflow-x-auto">
            <Table className="min-w-[1500px]">
              <TableHeader>
                <tr>
                  {canW ? (
                    <TableHead style={{ width: 44 }}>
                      <Checkbox
                        ref={(el) => {
                          // Indeterminate is a DOM property, not an attribute —
                          // there is no way to express it in JSX.
                          if (el) el.indeterminate = somePageSel && !allPageSel;
                        }}
                        checked={allPageSel}
                        onChange={togglePage}
                        aria-label={t.mdSelAll}
                      />
                    </TableHead>
                  ) : null}
                  {heads.map((h) => (
                    <TableHead key={h.label} style={h.style}>
                      {h.label}
                    </TableHead>
                  ))}
                </tr>
              </TableHeader>
              <TableBody>
                {pg.rows.map((u) => (
                  <TableRow key={u.id} selected={sel.has(u.code)}>
                    {canW ? (
                      <TableCell>
                        <Checkbox
                          checked={sel.has(u.code)}
                          onChange={() => toggleRow(u.code)}
                          aria-label={`${t.mdSelRow} — ${u.code}`}
                        />
                      </TableCell>
                    ) : null}
                    <TableCell>
                      <NameCell name={u.code} />
                    </TableCell>
                    {/* Names come resolved from the API, so renaming a class
                        shows here immediately with no per-unit update. */}
                    <TableCell>
                      <Badge variant="info">{u.className}</Badge>
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.typeName}
                    </TableCell>
                    <TableCell>{u.modelName}</TableCell>
                    <TableCell>{u.brandName}</TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.simperCodeName ?? "—"}
                    </TableCell>
                    {/* Named rather than dashed: no department is a category
                        here — a company-wide asset — not a blank to be filled. */}
                    <TableCell className="text-(--text-secondary)">
                      {u.departmentName ?? (
                        <span className="text-(--text-tertiary) italic">
                          {t.udbGlobal}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-(--text-secondary)">
                      {u.serial}
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.engineBrand}
                    </TableCell>
                    <TableCell className="text-(--text-secondary)">
                      {u.description}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-2">
                        {u.active ? (
                          <Badge variant="success" dot>
                            {t.stAktif}
                          </Badge>
                        ) : (
                          <Badge variant="danger" dot>
                            {t.stNonaktif}
                          </Badge>
                        )}
                        {u.standby ? (
                          <Badge variant="warning" dot>
                            {t.cmStandby}
                          </Badge>
                        ) : null}
                        {u.breakdown ? (
                          <Badge variant="danger" dot>
                            {t.cmBreakdown}
                          </Badge>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      {/* Both states get a badge. A dash reads as "not
                          recorded", and not being fit to work is a fact about
                          the unit rather than a field nobody filled in. */}
                      <Badge variant={u.ftw ? "success" : "danger"} dot>
                        {u.ftw ? t.cmFtw : t.cmNonFtw}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        {canW ? (
                          <>
                            <IconButton
                              aria-label={t.udbEditT}
                              onClick={() =>
                                router.push(
                                  `${base}/${encodeURIComponent(u.code)}/edit`
                                )
                              }
                            >
                              <Pencil />
                            </IconButton>
                            <IconButton
                              danger
                              aria-label={t.empDel}
                              onClick={() => setDelTarget(u)}
                            >
                              <Trash2 />
                            </IconButton>
                          </>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <StateBox
            icon={<Search className="text-(--color-primary-bright)" />}
            title={t.noResTitle}
            body={t.usEmptyB}
          />
        )}

        <PanelFoot>
          <FootSum>
            {t.attSumA} <b>{pg.range}</b> {t.attSumB} <b>{pg.total}</b>{" "}
            {t.udbSumB}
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

      <Dialog
        open={!!delTarget}
        onClose={() => setDelTarget(null)}
        labelledBy="udbd-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        {/* Unit wording throughout. This dialog was reading from the master
            catalogue's strings, so it offered to delete an *entry* and its
            button said "Hapus karyawan". */}
        <DialogTitle id="udbd-t">
          {t.udbDelT} &ldquo;{delTarget?.code}&rdquo;?
        </DialogTitle>
        <DialogBody>{t.udbDelB}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDelTarget(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={del.isPending}
            onClick={() => delTarget && del.mutate(delTarget)}
          >
            {t.udbDelDo}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={bulkOpen}
        onClose={() => setBulkOpen(false)}
        labelledBy="udbb-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="udbb-t">{t.udbBulkDelT}</DialogTitle>
        <DialogBody>
          <b>{selectedRows.length}</b> {t.udbSumB} — {t.udbBulkDelB}
        </DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setBulkOpen(false)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={bulkDel.isPending || !selectedRows.length}
            onClick={() => bulkDel.mutate(selectedRows.map((r) => r.code))}
          >
            {t.mdBulkDel}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}
