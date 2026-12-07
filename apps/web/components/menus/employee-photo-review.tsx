"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ImageOff, ScanFace } from "lucide-react";

import { errorMessage } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  approvePhoto,
  currentPhotoUrl,
  photoSubmissionsKey,
  photoSubmissionsQueryOptions,
  rejectPhoto,
  submissionPhotoUrl,
  type PhotoSubmissionItem,
} from "@/lib/queries/photo-submissions";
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
import { Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";

import { cleanReason, nextAfter } from "./photo-review-rules";

/** Longest reason the API takes (`PHOTO_REJECT_REASON_MAX` in contracts). */
const REASON_MAX = 300;

/**
 * One portrait in the review pane. Served by the API behind a session cookie,
 * which the Next image optimizer cannot forward — the same reason `Avatar`
 * uses a plain `<img>`.
 */
function Portrait({
  src,
  alt,
  label,
  emptyLabel,
}: {
  src: string | null;
  alt: string;
  label: string;
  emptyLabel: string;
}) {
  return (
    <figure className="flex min-w-0 flex-1 flex-col gap-2">
      <figcaption className="text-xs font-semibold text-(--text-secondary)">
        {label}
      </figcaption>
      <div className="grid aspect-[3/4] max-h-[min(40dvh,340px)] w-full place-items-center overflow-hidden rounded-card bg-(--fill-subtle)">
        {src ? (
          // Keyed on the source so the previous person's face is never left
          // on screen while the next one loads.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={src}
            src={src}
            alt={alt}
            className="size-full object-contain"
          />
        ) : (
          <span className="flex flex-col items-center gap-2 text-sm text-(--text-tertiary)">
            <ImageOff className="size-6" />
            {emptyLabel}
          </span>
        )}
      </div>
    </figure>
  );
}

type Queue = { total: number; items: PhotoSubmissionItem[] };

/**
 * One person's photo under review. Rendered with a `key` of the person and
 * the submission, so a reason typed for one never outlives the photo it was
 * written about: a refetch that swaps who is on screen, or an employee who
 * sends a new photo, starts the pane afresh.
 */
function ReviewPane({
  current,
  busy,
  onClose,
  onApprove,
  onReject,
}: {
  current: PhotoSubmissionItem;
  busy: boolean;
  onClose: () => void;
  onApprove: () => void;
  onReject: (reason: string) => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = React.useState("");
  const trimmed = cleanReason(reason);

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{current.name}</span>
          <Badge variant="info">{current.positionName}</Badge>
          <span className="text-xs text-(--text-tertiary)">
            {t.photoReviewSent} {new Date(current.submittedAt).toLocaleString()}
          </span>
        </div>

        <p className="text-sm text-(--text-secondary)">{t.photoReviewHint}</p>

        <div className="flex gap-4">
          <Portrait
            src={current.hasOfficialPhoto ? currentPhotoUrl(current) : null}
            alt={`${t.photoReviewCurrent}: ${current.name}`}
            label={t.photoReviewCurrent}
            emptyLabel={t.photoReviewNoCurrent}
          />
          <Portrait
            src={submissionPhotoUrl(current)}
            alt={`${t.photoReviewNew}: ${current.name}`}
            label={t.photoReviewNew}
            emptyLabel={t.photoReviewNoCurrent}
          />
        </div>

        <Field
          label={t.photoRejectReason}
          htmlFor="photo-reject-reason"
          helper={t.photoRejectHint}
        >
          <Textarea
            id="photo-reject-reason"
            rows={2}
            maxLength={REASON_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>

      <DialogActions className="w-full">
        <Button variant="ghost" className="mr-auto" onClick={onClose}>
          {t.photoClose}
        </Button>
        <Button
          variant="destructive"
          disabled={!trimmed || busy}
          onClick={() => trimmed && onReject(trimmed)}
        >
          {t.photoReject}
        </Button>
        <Button disabled={busy} onClick={onApprove}>
          {t.photoApprove}
        </Button>
      </DialogActions>
    </>
  );
}

/**
 * The admin's queue of photos employees sent from the phone, one decision at
 * a time. Nothing here changes a photo until "Setujui": a photo nobody has looked at
 * never reaches a wall or a card. Mounted only while open, so
 * a reopened dialog starts clean.
 */
export function PhotoReviewDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const queue = useQuery(photoSubmissionsQueryOptions());
  const items = React.useMemo(() => queue.data?.items ?? [], [queue.data]);

  const [picked, setPicked] = React.useState<string | null>(null);

  // The person on screen: the one picked if still waiting, else the first.
  const current: PhotoSubmissionItem | null =
    items.find((item) => item.nik === picked) ?? items[0] ?? null;

  const decide = useMutation({
    // Everything the request and its aftermath need travels as the variable:
    // a refetch landing while it is in flight must not change who the toast
    // names or who comes up next.
    mutationFn: async (v: {
      action: "approve" | "reject";
      nik: string;
      name: string;
      reason?: string;
      next: string | null;
    }) => {
      if (v.action === "approve") await approvePhoto(v.nik);
      else await rejectPhoto(v.nik, v.reason ?? "");
    },
    onSuccess: async (_d, v) => {
      pushToast(
        "success",
        v.action === "approve" ? t.photoApprovedT : t.photoRejectedT,
        v.name
      );
      // Out of the list at once, so the form never flashes the person just
      // decided while the refetch is on its way.
      queryClient.setQueryData<Queue>(photoSubmissionsKey, (old) =>
        old
          ? {
              total: Math.max(0, old.total - 1),
              items: old.items.filter((item) => item.nik !== v.nik),
            }
          : old
      );
      setPicked(v.next);
      // An approval changes the photo every list and card shows.
      if (v.action === "approve")
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["employees"] }),
          queryClient.invalidateQueries({ queryKey: ["employee", v.nik] }),
        ]);
    },
    onError: (error) =>
      pushToast("error", t.photoReviewTitle, errorMessage(error, t.loginErr)),
    // Success or refusal, the queue is read again: a photo already decided or
    // replaced by somebody else should not stay on the list.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: photoSubmissionsKey }),
  });

  return (
    <Dialog
      open
      onClose={onClose}
      labelledBy="photo-review-t"
      className="w-[min(980px,100%)]"
    >
      <DialogIcon>
        <ScanFace />
      </DialogIcon>
      <DialogTitle id="photo-review-t">{t.photoReviewTitle}</DialogTitle>
      <DialogBody>{t.photoReviewSub}</DialogBody>

      <div className="mt-4 flex min-h-0 flex-1 gap-4 overflow-hidden max-md:flex-col">
        {queue.isError && !queue.data ? (
          <p role="alert" className="text-sm text-(--color-danger-text)">
            {t.photoReviewLoadErr}
          </p>
        ) : !items.length ? (
          <p
            role="status"
            className="py-10 text-center text-sm text-(--text-secondary)"
          >
            {queue.isPending ? "…" : t.photoReviewEmpty}
          </p>
        ) : (
          <>
            <ul
              aria-label={t.photoReviewTitle}
              className="flex max-h-60 w-full flex-none flex-col gap-1 overflow-y-auto md:max-h-none md:w-[260px]"
            >
              {items.map((item) => (
                <li key={item.nik}>
                  <button
                    type="button"
                    onClick={() => setPicked(item.nik)}
                    aria-current={
                      item.nik === current?.nik ? "true" : undefined
                    }
                    className={cn(
                      "flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-control border border-transparent px-3 py-2 text-left transition-colors hover:bg-(--fill-hover)",
                      item.nik === current?.nik &&
                        "border-(--glass-1-border) bg-(--fill-subtle)"
                    )}
                  >
                    <span className="text-sm font-semibold">{item.name}</span>
                    <span className="font-mono text-xs text-(--text-secondary) tabular-nums">
                      {item.nik} · {item.departmentName}
                    </span>
                  </button>
                </li>
              ))}
            </ul>

            {current ? (
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                <ReviewPane
                  key={`${current.nik}:${current.submittedAt}`}
                  current={current}
                  busy={decide.isPending}
                  onClose={onClose}
                  onApprove={() =>
                    decide.mutate({
                      action: "approve",
                      nik: current.nik,
                      name: current.name,
                      next: nextAfter(items, current.nik),
                    })
                  }
                  onReject={(reason) =>
                    decide.mutate({
                      action: "reject",
                      nik: current.nik,
                      name: current.name,
                      reason,
                      next: nextAfter(items, current.nik),
                    })
                  }
                />
              </div>
            ) : (
              <p className="text-sm text-(--text-secondary)">
                {t.photoReviewPick}
              </p>
            )}
          </>
        )}
      </div>

      {current ? null : (
        <DialogActions className="justify-start">
          <Button variant="ghost" onClick={onClose}>
            {t.photoClose}
          </Button>
        </DialogActions>
      )}
    </Dialog>
  );
}
