"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Sparkles, Upload } from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import { fmt, useI18n } from "@/lib/i18n";
import {
  planBoardKey,
  planDefaultQueryOptions,
  planResetPreviewQueryOptions,
} from "@/lib/queries/fleet-allocation";
import { useNavigation } from "@/lib/use-navigation";
import { Button, Spinner } from "@/components/ui/button";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";

import { canConfirmReset, defaultLine, resetSummary } from "./plan-default";
import { GenerateDialog } from "./plan-generate-dialog";
import { PlanStat } from "./plan-stat";

/** "29 Okt 2026" — the day matters, a default can be weeks old. */
function dateOf(iso: string, lang: string) {
  return new Date(iso).toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/**
 * The actions that change the plan itself, kept apart from the view filters:
 * Generate (spares onto today's empty units), Import (which sets the saved
 * default) and Reset (which brings the live PLAN back to it), with the
 * default's one-line description beneath them. Neither Generate nor Reset
 * acts by itself: each opens a dialog that shows what would change and waits
 * for a second, explicit click.
 */
export function PlanDefaultBar({ canManage }: { canManage: boolean }) {
  const { t, lang } = useI18n();
  const nav = useNavigation();
  const [open, setOpen] = React.useState(false);
  const [generating, setGenerating] = React.useState(false);
  const defaultQ = useQuery(planDefaultQueryOptions());
  const info = defaultQ.data ?? null;
  // A failed read is not "no default": saying so would send someone to
  // upload a file the server already holds.
  const line = defaultQ.isPending
    ? "…"
    : defaultQ.isError
      ? t.faDefErr
      : defaultLine(
          info,
          { none: t.faDefNone, prefix: t.faDefPrefix, pairs: t.faImpRows },
          (iso) => dateOf(iso, lang)
        );

  return (
    <div className="flex max-w-full min-w-0 flex-col items-start gap-1.5 sm:items-end">
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            className="h-10"
            onClick={() => setGenerating(true)}
          >
            <Sparkles />
            {t.faPlanGenBtn}
          </Button>
          <Button
            variant="secondary"
            className="h-10"
            pending={nav.isPending("/fleet-allocation/import")}
            onClick={() => nav.push("/fleet-allocation/import")}
          >
            <Upload />
            {t.upImport}
          </Button>
          <Button
            variant="secondary"
            className="h-10"
            disabled={!info}
            onClick={() => setOpen(true)}
          >
            <RotateCcw />
            {t.faResetBtn}
          </Button>
        </div>
      ) : null}
      <span
        className="max-w-[min(420px,100%)] min-w-0 truncate text-xs text-(--text-tertiary)"
        title={line}
      >
        {line}
      </span>
      {canManage ? (
        <>
          <ResetDialog open={open} onClose={() => setOpen(false)} />
          {generating ? (
            <GenerateDialog onClose={() => setGenerating(false)} />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * The confirmation Reset always goes through (owner, 2026-10-29): it fetches
 * the diff on open, names what would be released, assigned and skipped, and
 * warns that the engine, the provisional fleet wall and the slips read the
 * PLAN. Confirm stays disabled until a non-empty diff has loaded.
 */
function ResetDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const previewQ = useQuery({
    ...planResetPreviewQueryOptions(),
    enabled: open,
  });
  const preview = previewQ.data;
  const summary = preview ? resetSummary(preview) : null;

  const resetM = useMutation({
    mutationFn: async () => {
      const result = await api.v1["fleet-allocation"].plan.reset.post();
      if (result.error) throw result.error;
      return result.data;
    },
    onSuccess: async (data) => {
      // The board key is the prefix of the default, the reset preview, the
      // candidates and every unit's history, so this one reaches them all.
      await queryClient.invalidateQueries({ queryKey: planBoardKey });
      pushToast(
        "success",
        t.faResetDoneT,
        data
          ? fmt(t.faResetDoneD, {
              released: data.released,
              assigned: data.assigned,
              skipped: data.skipped.length,
            })
          : ""
      );
      onClose();
    },
    onError: (error) =>
      pushToast("error", t.faResetBtn, errorMessage(error, t.loginErr)),
  });

  // A reset on its way cannot be walked away from by Escape or the scrim.
  const close = () => {
    if (!resetM.isPending) onClose();
  };

  const canConfirm = canConfirmReset({
    preview,
    loading: previewQ.isFetching,
    pending: resetM.isPending,
    failed: previewQ.isError,
  });

  return (
    <Dialog
      open={open}
      onClose={close}
      labelledBy="fa-reset-t"
      className="w-[min(560px,100%)]"
    >
      <DialogIcon variant="danger">
        <RotateCcw />
      </DialogIcon>
      <DialogTitle id="fa-reset-t">{t.faResetT}</DialogTitle>
      <DialogBody>{t.faResetB}</DialogBody>

      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {previewQ.isError ? (
          <p
            role="alert"
            className="rounded-control border border-(--badge-danger-border) bg-(--badge-danger-fill) px-3 py-2.5 text-xs text-(--color-danger-text)"
          >
            {errorMessage(previewQ.error, t.loginErr)}
          </p>
        ) : !preview || !summary ? (
          <p
            role="status"
            className="flex items-center gap-2 text-sm text-(--text-secondary)"
          >
            <Spinner />
            {t.faResetLoading}
          </p>
        ) : (
          <>
            <div className="flex gap-2">
              <PlanStat n={summary.release} label={t.faResetRelease} />
              <PlanStat n={summary.assign} label={t.faResetAssign} />
              <PlanStat n={summary.skipped} label={t.faResetSkipped} />
            </div>
            {summary.empty ? (
              <p className="text-sm text-(--text-secondary)">
                {t.faResetEmpty}
              </p>
            ) : null}
            {preview.skipped.length ? (
              <div>
                <p className="mb-1 text-xs font-semibold text-(--text-secondary)">
                  {t.faResetSkippedT}
                </p>
                <p className="mb-1 text-xs text-(--text-tertiary)">
                  {t.faResetSkippedNote}
                </p>
                <ul className="max-h-[24vh] overflow-y-auto rounded-control border border-(--glass-2-border) p-2 text-xs">
                  {preview.skipped.map((s) => (
                    <li key={`${s.unit}-${s.nik}`} className="py-1">
                      <span className="font-mono font-semibold">{s.unit}</span>{" "}
                      <span className="font-mono">{s.nik}</span> {s.name}
                      <span className="block text-(--text-tertiary)">
                        {s.reason}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p
              role="note"
              className="rounded-control border border-(--badge-warning-border) bg-(--badge-warning-fill) px-3 py-2.5 text-xs text-(--badge-warning-text)"
            >
              {t.faResetWarn}
            </p>
          </>
        )}
      </div>

      <DialogActions>
        <Button variant="ghost" onClick={close} disabled={resetM.isPending}>
          {t.btnCancel}
        </Button>
        <Button
          variant="destructive"
          disabled={!canConfirm}
          onClick={() => resetM.mutate()}
        >
          {resetM.isPending ? <Spinner /> : null}
          {t.faResetConfirm}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
