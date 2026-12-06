"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Download,
  History,
  Pencil,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Trash2,
  Undo2,
} from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  mobileReleasesKey,
  mobileReleasesQueryOptions,
  releaseApkUrl,
  type MobileRelease,
} from "@/lib/queries/mobile-releases";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { Checkbox, ToggleRow } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogIcon,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { Panel, SectionTitle } from "@/components/ui/panel";
import { StatCard } from "@/components/ui/stat-card";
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

import { fmtBytes, releaseSummary } from "./setting-android-rules";
import { AndroidUploadPanel } from "./setting-android-upload";

const CARD_INFO = {
  background: "rgba(0,212,255,.14)",
  borderColor: "rgba(0,212,255,.4)",
  color: "var(--color-primary-bright)",
};
const CARD_WARNING = {
  background: "var(--badge-warning-fill)",
  borderColor: "var(--badge-warning-border)",
  color: "var(--badge-warning-text)",
};

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const label = (r: Pick<MobileRelease, "versionName" | "versionCode">) =>
  `${r.versionName} (${r.versionCode})`;

type Patch = { active?: boolean; mandatory?: boolean; notes?: string | null };

/**
 * Setting → Versi Android (owner, 2026-12-05): the releases of the sideloaded
 * app. What the phones are told comes from here and nowhere else; the API's
 * version check answers from the same rows (`GET /v1/mobile/version`).
 */
export function AndroidReleasesTab({ canW }: { canW: boolean }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const listQ = useQuery(mobileReleasesQueryOptions());
  const rows = React.useMemo(() => listQ.data ?? [], [listQ.data]);
  const { latest, minimum } = releaseSummary(rows);

  const [editing, setEditing] = React.useState<MobileRelease | null>(null);
  const [fNotes, setFNotes] = React.useState("");
  const [fMandatory, setFMandatory] = React.useState(false);
  const [withdrawing, setWithdrawing] = React.useState<MobileRelease | null>(
    null
  );
  const [deleting, setDeleting] = React.useState<MobileRelease | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: mobileReleasesKey });

  const patch = useMutation({
    mutationFn: async (input: { id: string; body: Patch; toast: string }) => {
      const { data, error } = await api.v1.mobile
        .releases({ id: input.id })
        .patch(input.body);
      if (error) throw error;
      return data;
    },
    onSuccess: async (release, input) => {
      await invalidate();
      pushToast("success", input.toast, label(release));
      setEditing(null);
      setWithdrawing(null);
    },
    onError: (error) =>
      pushToast("error", t.avEditT, errorMessage(error, t.loginErr)),
  });

  const delFile = useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await api.v1.mobile.releases({ id }).apk.delete();
      if (error) throw error;
      return data;
    },
    onSuccess: async (release) => {
      await invalidate();
      pushToast("success", t.avDelFileT, label(release));
      setDeleting(null);
    },
    onError: (error) =>
      pushToast("error", t.avDelFile, errorMessage(error, t.loginErr)),
  });

  function openEdit(r: MobileRelease) {
    setEditing(r);
    setFNotes(r.notes ?? "");
    setFMandatory(r.mandatory);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard
          icon={<Smartphone />}
          iconStyle={CARD_INFO}
          value={latest ? latest.versionName : t.avNone}
          label={t.avLatest}
          detail={
            latest ? (
              <>
                {t.avBuild} <b>{latest.versionCode}</b> · {t.avLatestD}
              </>
            ) : (
              t.avLatestD
            )
          }
        />
        <StatCard
          icon={<ShieldAlert />}
          iconStyle={CARD_WARNING}
          value={minimum ? minimum.versionName : t.avNoMinimum}
          label={t.avMinimum}
          detail={
            minimum ? (
              <>
                {t.avBuild} <b>{minimum.versionCode}</b> · {t.avMinimumD}
              </>
            ) : (
              t.avMinimumD
            )
          }
        />
      </div>

      {canW ? <AndroidUploadPanel /> : null}

      <Panel>
        <SectionTitle>
          <History />
          {t.avListT}
        </SectionTitle>
        {listQ.isPending ? (
          <TableSkeleton />
        ) : rows.length ? (
          <Table>
            <TableHeader>
              <tr>
                <TableHead>{t.avColVersion}</TableHead>
                <TableHead>{t.avColType}</TableHead>
                <TableHead>{t.thStatus}</TableHead>
                <TableHead>{t.avColSize}</TableHead>
                <TableHead>{t.avColUploaded}</TableHead>
                <TableHead style={{ width: 170 }}>{t.thAct}</TableHead>
              </tr>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>
                    <div className="font-semibold">{r.versionName}</div>
                    <div className="text-xs text-(--text-tertiary)">
                      {t.avBuild} {r.versionCode}
                    </div>
                    {r.notes ? (
                      <div className="mt-1 max-w-[320px] text-xs whitespace-pre-line text-(--text-secondary)">
                        {r.notes}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.mandatory ? "warning" : "neutral"}>
                      {r.mandatory ? t.avRequired : t.avOptional}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.active ? "success" : "danger"} dot>
                      {r.active
                        ? t.stAktif
                        : r.hasFile
                          ? t.avWithdrawn
                          : t.avNoFile}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-(--text-secondary) tabular-nums">
                    {fmtBytes(r.sizeBytes)}
                  </TableCell>
                  <TableCell className="text-(--text-secondary)">
                    <div>{stamp(r.createdAt)}</div>
                    {r.createdByName ? (
                      <div className="text-xs text-(--text-tertiary)">
                        {r.createdByName}
                      </div>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <ReleaseActions
                      release={r}
                      canW={canW}
                      busy={patch.isPending}
                      onEdit={() => openEdit(r)}
                      onWithdraw={() => setWithdrawing(r)}
                      onRestore={() =>
                        patch.mutate({
                          id: r.id,
                          body: { active: true },
                          toast: t.avRestoredT,
                        })
                      }
                      onDeleteFile={() => setDeleting(r)}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <StateBox
            icon={<Smartphone className="text-(--color-primary-bright)" />}
            title={t.avEmptyT}
            body={t.avEmptyB}
          />
        )}
      </Panel>

      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        labelledBy="av-edit-t"
      >
        <DialogIcon variant="info">
          <Pencil />
        </DialogIcon>
        <DialogTitle id="av-edit-t">
          {t.avEditT} {editing ? label(editing) : ""}
        </DialogTitle>
        <DialogBody>{t.avEditB}</DialogBody>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!editing) return;
            patch.mutate({
              id: editing.id,
              body: { notes: fNotes, mandatory: fMandatory },
              toast: t.avSavedT,
            });
          }}
        >
          <Field className="mt-4" label={t.avNotes} htmlFor="av-edit-notes">
            <Textarea
              id="av-edit-notes"
              value={fNotes}
              maxLength={2000}
              placeholder={t.avNotesPh}
              onChange={(e) => setFNotes(e.target.value)}
            />
          </Field>
          <ToggleRow className="mt-4" htmlFor="av-edit-mandatory">
            <Checkbox
              id="av-edit-mandatory"
              checked={fMandatory}
              onChange={(e) => setFMandatory(e.target.checked)}
            />
            {t.avMandatory}
          </ToggleRow>
          <p className="mt-1 ml-6 text-xs text-(--text-tertiary)">
            {t.avMandatoryHelp}
          </p>
          <DialogActions>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditing(null)}
            >
              {t.btnCancel}
            </Button>
            <Button type="submit" disabled={patch.isPending}>
              {t.avSave}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      <Dialog
        open={!!withdrawing}
        onClose={() => setWithdrawing(null)}
        labelledBy="av-wd-t"
      >
        <DialogIcon variant="danger">
          <Undo2 />
        </DialogIcon>
        <DialogTitle id="av-wd-t">
          {t.avWithdraw} {withdrawing ? label(withdrawing) : ""}?
        </DialogTitle>
        <DialogBody>{t.avWithdrawB}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setWithdrawing(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={patch.isPending}
            onClick={() =>
              withdrawing &&
              patch.mutate({
                id: withdrawing.id,
                body: { active: false },
                toast: t.avWithdrawnT,
              })
            }
          >
            {t.avWithdraw}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        labelledBy="av-del-t"
      >
        <DialogIcon variant="danger">
          <Trash2 />
        </DialogIcon>
        <DialogTitle id="av-del-t">
          {t.avDelFile} {deleting ? label(deleting) : ""}?
        </DialogTitle>
        <DialogBody>{t.avDelFileB}</DialogBody>
        <DialogActions>
          <Button variant="ghost" onClick={() => setDeleting(null)}>
            {t.btnCancel}
          </Button>
          <Button
            variant="destructive"
            disabled={delFile.isPending}
            onClick={() => deleting && delFile.mutate(deleting.id)}
          >
            {t.avDelFile}
          </Button>
        </DialogActions>
      </Dialog>
    </div>
  );
}

/** A row's actions: what a release can still have done to it. */
function ReleaseActions({
  release,
  canW,
  busy,
  onEdit,
  onWithdraw,
  onRestore,
  onDeleteFile,
}: {
  release: MobileRelease;
  canW: boolean;
  busy: boolean;
  onEdit: () => void;
  onWithdraw: () => void;
  onRestore: () => void;
  onDeleteFile: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex gap-2">
      {release.active && release.hasFile ? (
        <IconButton
          aria-label={t.avDownload}
          title={t.avDownload}
          onClick={() =>
            window.open(releaseApkUrl(release.id), "_blank", "noopener")
          }
        >
          <Download />
        </IconButton>
      ) : null}
      {canW ? (
        <>
          <IconButton aria-label={t.avEditT} title={t.avEditT} onClick={onEdit}>
            <Pencil />
          </IconButton>
          {release.active ? (
            <IconButton
              danger
              aria-label={t.avWithdraw}
              title={t.avWithdraw}
              onClick={onWithdraw}
            >
              <Undo2 />
            </IconButton>
          ) : release.hasFile ? (
            <>
              <IconButton
                aria-label={t.avRestore}
                title={t.avRestore}
                disabled={busy}
                onClick={onRestore}
              >
                <RotateCcw />
              </IconButton>
              <IconButton
                danger
                aria-label={t.avDelFile}
                title={t.avDelFile}
                onClick={onDeleteFile}
              >
                <Trash2 />
              </IconButton>
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
