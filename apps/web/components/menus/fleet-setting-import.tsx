"use client";

import * as React from "react";
import { notFound } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, Upload } from "lucide-react";

import {
  FLEET_IMPORT_COLUMNS,
  type FleetImportPreview,
} from "@universe/contracts";

import { api, errorMessage, fetchBlob } from "@/lib/api";
import { fmt, useI18n } from "@/lib/i18n";
import { fleetsKey } from "@/lib/queries/fleets";
import { useNavigation } from "@/lib/use-navigation";
import { useRole } from "@/components/providers/role-context";
import { Badge } from "@/components/ui/badge";
import { Button, Spinner } from "@/components/ui/button";
import { Dropzone } from "@/components/ui/dropzone";
import { Pagination, usePagination } from "@/components/ui/pagination";
import {
  FootSum,
  PageTitle,
  Panel,
  PanelFoot,
  Toolbar,
  ToolbarGroup,
  ToolbarTitle,
} from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { SearchInput } from "@/components/ui/search-input";
import { Segmented, SegmentedButton } from "@/components/ui/segmented";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";

type Stage = "idle" | "uploading" | "validating" | "results";

/* Named from the contract the API checks the header row against, so the
   hint cannot describe a file shape the import no longer accepts — the one
   it described until 2026-12-06 had been gone since 2026-09-04. */
const COLUMNS_TEXT = FLEET_IMPORT_COLUMNS.join(", ");

/**
 * Bulk fleet composition, following the shape `um-users-import.tsx`
 * established: template → dropzone → server-side validation preview →
 * explicit commit. One fleet per row, keyed by its digger; the API refuses
 * with the same rules the fleet form goes through.
 */
/**
 * The row kinds, in the order the preview leads with them.
 *
 * Not file order: the question this table answers is *is there anything here I
 * would rather not approve*, and an update rewrites a formation somebody may have arranged by hand.
 * What only adds comes next, and rows that change nothing come last — they are
 * there to prove the file was read in full. Row number still breaks the tie,
 * so following the spreadsheet inside one status is unchanged.
 */
type PrevKind = "updated" | "new" | "unchanged";

const PREV_ORDER: Record<PrevKind, number> = {
  updated: 0,
  new: 1,
  unchanged: 2,
};

export function FleetImport({
  returnTo,
}: {
  /** The list view to go back to, already made safe by the route. */
  returnTo: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { access } = useRole();
  const nav = useNavigation();

  const [stage, setStage] = React.useState<Stage>("idle");

  const [pct, setPct] = React.useState(0);
  const [file, setFile] = React.useState<File | null>(null);
  const [preview, setPreview] = React.useState<FleetImportPreview | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [fatal, setFatal] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const [qPrev, setQPrev] = React.useState("");
  const [prevF, setPrevF] = React.useState<PrevKind | "all">("all");
  const [qErr, setQErr] = React.useState("");

  async function downloadTemplate() {
    let blob: Blob;
    try {
      // fetchBlob, not Eden — Treaty decodes an unrecognised body as text,
      // which mangles the workbook past recovery.
      blob = await fetchBlob("/v1/fleets/import/template");
    } catch (error) {
      pushToast(
        "error",
        t.upTemplate,
        error instanceof Error ? error.message : t.loginErr
      );
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "template_fleet.xlsx";
    a.click();
    URL.revokeObjectURL(url);
    pushToast(
      "success",
      t.toastTemplateT,
      fmt(t.flImpTplD, { columns: COLUMNS_TEXT })
    );
  }

  async function validate(picked: File) {
    setFile(picked);
    setPreview(null);
    setFatal(null);
    setStage("uploading");
    setPct(15);

    const timer = setInterval(() => setPct((p) => (p < 85 ? p + 10 : p)), 120);
    const { data, error } = await api.v1.fleets.import.validate.post({
      file: picked,
    });
    clearInterval(timer);
    setPct(100);

    if (error || !data) {
      setStage("idle");
      setFatal(errorMessage(error, t.loginErr));
      return;
    }
    setStage("validating");
    setPreview(data as FleetImportPreview);
    setTimeout(() => setStage("results"), 300);
  }

  async function commit() {
    if (!file) return;
    setBusy(true);
    const { data, error } = await api.v1.fleets.import.commit.post({ file });
    setBusy(false);
    if (error || !data) {
      pushToast("error", t.upImport, errorMessage(error, t.loginErr));
      return;
    }
    await queryClient.invalidateQueries({ queryKey: fleetsKey });
    pushToast(
      "success",
      t.flImpDoneT,
      `${data.created} ${t.umImpCreated} · ${data.updated} ${t.umImpUpdated}`
    );
    setStage("idle");
    setPreview(null);
    setFile(null);
    nav.replace(returnTo);
  }

  const prevRows = (preview?.rows ?? [])
    .filter((r) => {
      if (prevF !== "all" && r.kind !== prevF) return false;
      const needle = qPrev.trim().toLowerCase();
      return (
        !needle ||
        r.leader.toLowerCase().includes(needle) ||
        r.units.some((u) => u.toLowerCase().includes(needle))
      );
    })
    /* Copied before sorting: `preview.rows` is the parsed answer the commit is
       checked against, and reordering it in place would make what gets written
       depend on how the screen happened to be filtered. */
    .slice()
    .sort(
      (a, b) =>
        PREV_ORDER[a.kind] - PREV_ORDER[b.kind] || Number(a.row) - Number(b.row)
    );
  const pgPrev = usePagination(prevRows);

  const errRows = (preview?.errors ?? []).filter((e) => {
    const needle = qErr.trim().toLowerCase();
    return (
      !needle ||
      e.nik.toLowerCase().includes(needle) ||
      e.emp.toLowerCase().includes(needle) ||
      e.issue.toLowerCase().includes(needle)
    );
  });
  const pgErr = usePagination(errRows);

  const chips = preview
    ? [
        {
          n: preview.newCount,
          label: t.umImpNew,
          bg: "var(--badge-success-fill)",
          border: "var(--badge-success-border)",
          color: "var(--badge-success-text)",
        },
        {
          n: preview.updatedCount,
          label: t.umImpUpd,
          bg: "var(--badge-warning-fill)",
          border: "var(--badge-warning-border)",
          color: "var(--badge-warning-text)",
        },
        {
          n: preview.supportCount,
          label: t.flImpSupport,
          bg: "var(--badge-info-fill)",
          border: "var(--badge-info-border)",
          color: "var(--badge-info-text)",
        },
        {
          n: preview.breakdownCount,
          label: t.flImpBreakdown,
          bg: "var(--badge-neutral-fill)",
          border: "var(--badge-neutral-border)",
          color: "var(--badge-neutral-text)",
        },
        {
          n: preview.standbyCount,
          label: t.flImpStandby,
          bg: "var(--badge-neutral-fill)",
          border: "var(--badge-neutral-border)",
          color: "var(--badge-neutral-text)",
        },
        {
          n: preview.errorCount,
          label: t.umImpErr,
          bg: "var(--badge-danger-fill)",
          border: "var(--badge-danger-border)",
          color: "var(--color-danger-text)",
        },
      ]
    : [];

  /* What the commit would take away, spelled out before it does.
     The file is the whole yard for one day, so a formation it never names is
     one the yard has disbanded — but a wrong file says the same thing, and the
     difference is only visible to the person holding it. */
  const removals =
    preview && (preview.disband.length || preview.released.length)
      ? [
          /* Standby is not listed here since 2026-09-15: a standby unit keeps
             its formation and is still crewed, so it is not leaving. */
          { label: t.flImpDisband, codes: preview.disband },
          { label: t.flImpReleased, codes: preview.released },
        ].filter((g) => g.codes.length)
      : [];

  /* Presentation only — the API refuses every import endpoint without
     `manage` on the fleet-setting menu regardless of what this renders. */
  if (access("fleet-setting") !== "manage") notFound();

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.flImpTitle} sub={t.flImpSub}>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="ghost"
            pending={nav.isPending(returnTo)}
            onClick={() => nav.replace(returnTo)}
          >
            <ArrowLeft />
            {t.flImpBack}
          </Button>
          <Button variant="secondary" onClick={downloadTemplate}>
            <Download />
            {t.upTemplate}
          </Button>
        </div>
      </PageTitle>

      <Panel>
        <Dropzone
          icon={<Upload />}
          title={t.flImpDzTitle}
          hint={fmt(t.flImpHint, { columns: COLUMNS_TEXT })}
          aria-label={t.flImpDzTitle}
          dragging={dragging}
          onDragChange={setDragging}
          onPick={() => fileRef.current?.click()}
          onDropFile={() => fileRef.current?.click()}
        />
        <input
          ref={fileRef}
          type="file"
          accept=".xlsx"
          className="hidden"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            if (picked) void validate(picked);
            e.target.value = "";
          }}
        />

        {stage === "uploading" || stage === "validating" ? (
          <div className="mt-5">
            <div className="mb-2 flex justify-between text-sm">
              <span className="font-semibold">{file?.name}</span>
              <span className="font-mono text-(--text-secondary)">
                {Math.round(pct)}%
              </span>
            </div>
            <Progress value={pct} />
            <p className="mt-2 text-xs text-(--text-tertiary)">
              {stage === "validating" ? t.umImpValidating : t.upUploading}
            </p>
          </div>
        ) : null}

        {fatal ? (
          <p
            role="alert"
            className="mt-4 rounded-control border border-(--badge-danger-border) bg-(--badge-danger-fill) px-3 py-2.5 text-xs text-(--color-danger-text)"
          >
            {fatal}
          </p>
        ) : null}
      </Panel>

      {stage === "results" && preview ? (
        <>
          <Panel>
            <Toolbar className="mb-4">
              <ToolbarTitle>
                {t.upPrevTitle} — {preview.fileName}
              </ToolbarTitle>
              <ToolbarGroup>
                {/* Offered in the same order the table is sorted in, so the
                    control reads as a way into the list rather than as a
                    second, competing arrangement of it. */}
                <Segmented role="group" aria-label={t.filter}>
                  {(
                    [
                      ["all", t.segAll],
                      ["updated", t.umImpUpd],
                      ["new", t.umImpNew],
                      ["unchanged", t.mdImpSame],
                    ] as [PrevKind | "all", string][]
                  ).map(([value, label]) => (
                    <SegmentedButton
                      key={value}
                      active={prevF === value}
                      onClick={() => setPrevF(value)}
                    >
                      {label}
                    </SegmentedButton>
                  ))}
                </Segmented>
                <SearchInput
                  className="w-[240px]"
                  placeholder={t.searchUnit}
                  aria-label={t.searchUnit}
                  value={qPrev}
                  onChange={(e) => setQPrev(e.target.value)}
                />
              </ToolbarGroup>
            </Toolbar>

            <div className="mb-5 flex flex-wrap gap-3">
              {chips.map((c) => (
                <div
                  key={c.label}
                  className="flex min-w-[180px] flex-1 items-center gap-3 rounded-card border px-4 py-3"
                  style={{ background: c.bg, borderColor: c.border }}
                >
                  <div>
                    <div
                      className="text-xl font-bold tabular-nums"
                      style={{ color: c.color }}
                    >
                      {c.n}
                    </div>
                    <div className="text-xs" style={{ color: c.color }}>
                      {c.label}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* The spare pool's ride this file sets. Informational, not a
                removal: it replaces the last file's buses (2026-09-15). */}
            {preview.spare.length ? (
              <div className="mb-5 rounded-card border border-(--badge-info-border) bg-(--badge-info-fill) p-4">
                <div className="mb-2 text-sm font-semibold text-(--badge-info-text)">
                  {t.flImpSpare}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {preview.spare.map((s) => (
                    <Badge key={s.row} variant="info">
                      {s.transport}
                    </Badge>
                  ))}
                  <span className="text-xs text-(--badge-info-text)">
                    {preview.spare[0]!.area}
                  </span>
                </div>
              </div>
            ) : null}

            {/* Read before pressing commit, not discovered after it. */}
            {removals.length ? (
              <div className="mb-5 rounded-card border border-(--badge-danger-border) bg-(--badge-danger-fill) p-4">
                <div className="mb-2 text-sm font-semibold text-(--color-danger-text)">
                  {t.flImpRemoveT}
                </div>
                <p className="mb-3 max-w-[70ch] text-xs text-(--color-danger-text)">
                  {t.flImpRemoveB}
                </p>
                <div className="flex flex-col gap-3">
                  {removals.map((g) => (
                    <div key={g.label}>
                      <div className="mb-1 text-xs font-semibold text-(--color-danger-text)">
                        {g.label} ({g.codes.length})
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {g.codes.map((c) => (
                          <Badge key={c} variant="danger">
                            {c}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <Table>
              <TableHeader>
                <tr>
                  <TableHead className="w-[80px]">{t.thRow}</TableHead>
                  <TableHead className="w-[110px]">{t.thType}</TableHead>
                  <TableHead>{t.flDigger}</TableHead>
                  <TableHead>{t.flLoc}</TableHead>
                  <TableHead>{t.flBus}</TableHead>
                  <TableHead>{t.flUnits}</TableHead>
                  <TableHead>{t.umImpChanges}</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {pgPrev.rows.map((r) => (
                  <TableRow key={r.row}>
                    <TableCell className="font-mono">{r.row}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          r.kind === "new"
                            ? "success"
                            : r.kind === "updated"
                              ? "warning"
                              : "neutral"
                        }
                        dot
                      >
                        {r.kind === "new"
                          ? t.umImpNew
                          : r.kind === "updated"
                            ? t.umImpUpd
                            : t.umImpSame}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono font-semibold">
                      {r.leader}
                    </TableCell>
                    <TableCell>{r.area}</TableCell>
                    <TableCell className="font-mono">
                      {r.transports.length ? r.transports.join(", ") : "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex max-w-[320px] flex-wrap gap-1">
                        {r.units.map((u) => (
                          <Badge key={u} variant="info">
                            {u}
                          </Badge>
                        ))}
                      </div>
                    </TableCell>
                    {/* Naming each field an update would overwrite is what
                        stops a hand-edited composition vanishing quietly. */}
                    <TableCell className="text-(--text-secondary)">
                      {r.changes.length ? (
                        <div className="flex flex-col gap-0.5 text-xs">
                          {r.changes.map((c) => (
                            <span key={c.field}>
                              <b>{c.field}</b>: {c.from ?? "—"} → {c.to ?? "—"}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-(--text-tertiary)">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PanelFoot>
              <FootSum>
                {t.attSumA} <b>{pgPrev.range}</b> {t.attSumB}{" "}
                <b>{pgPrev.total}</b> {t.umImpPrevB}
              </FootSum>
              <Pagination
                page={pgPrev.page}
                pageCount={pgPrev.pageCount}
                onPage={pgPrev.setPage}
                per={pgPrev.per}
                perOptions={["10", "25", "50"]}
                onPer={pgPrev.setPer}
              />
            </PanelFoot>
          </Panel>

          <Panel>
            <Toolbar className="mb-4">
              <ToolbarTitle>{t.upResults}</ToolbarTitle>
              <ToolbarGroup>
                <SearchInput
                  className="w-[240px]"
                  placeholder={t.searchUnit}
                  aria-label={t.searchUnit}
                  value={qErr}
                  onChange={(e) => setQErr(e.target.value)}
                />
              </ToolbarGroup>
            </Toolbar>
            <Table>
              <TableHeader>
                <tr>
                  <TableHead className="w-[90px]">{t.thRow}</TableHead>
                  <TableHead>{t.flDigger}</TableHead>
                  <TableHead>{t.cmDetail}</TableHead>
                  <TableHead>{t.thIssue}</TableHead>
                  <TableHead>{t.thType}</TableHead>
                </tr>
              </TableHeader>
              <TableBody>
                {pgErr.rows.map((e) => (
                  <TableRow key={`${e.row}-${e.nik}`}>
                    <TableCell className="font-mono">{e.row}</TableCell>
                    <TableCell className="font-mono">{e.nik}</TableCell>
                    <TableCell>{e.emp}</TableCell>
                    <TableCell>{e.issue}</TableCell>
                    <TableCell>
                      <Badge variant={e.badgeVariant} dot>
                        {e.badge}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PanelFoot>
              <FootSum>
                {preview.errorCount > 0 ? t.umImpBlocked : t.umImpFoot}
              </FootSum>
              <div className="flex flex-wrap items-center gap-4">
                <Pagination
                  page={pgErr.page}
                  pageCount={pgErr.pageCount}
                  onPage={pgErr.setPage}
                  per={pgErr.per}
                  perOptions={["10", "25", "50"]}
                  onPer={pgErr.setPer}
                />
                <Button
                  onClick={commit}
                  disabled={busy || preview.errorCount > 0}
                >
                  {busy ? <Spinner /> : null}
                  {busy
                    ? t.upImporting
                    : `${t.upImport} ${preview.newCount + preview.updatedCount} ${t.flImpFleets}`}
                </Button>
              </div>
            </PanelFoot>
          </Panel>
        </>
      ) : null}
    </div>
  );
}
