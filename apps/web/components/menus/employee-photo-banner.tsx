"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";

import { api, errorMessage } from "@/lib/api";
import {
  clearStagedPhoto,
  stagedPhotoFor,
} from "@/lib/employees-photo-handoff";
import { useI18n } from "@/lib/i18n";
import { useNavigation } from "@/lib/use-navigation";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";

/**
 * Shown on the edit page an add was handed off to when the employee was saved
 * but the photo upload failed. The staged photo is only in memory, so after a
 * reload there is nothing to retry and the text says to choose the photo again.
 * Retrying uploads the photo alone: the employee already exists, so nothing
 * here can create one twice.
 */
export function EmployeePhotoBanner({
  nik,
  returnTo,
  editHref,
}: {
  nik: string;
  returnTo: string;
  /** This page's address without the failure marker. */
  editHref: string;
}) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const nav = useNavigation();
  const queryClient = useQueryClient();
  const [file] = React.useState(() => stagedPhotoFor(nik));
  const [busy, setBusy] = React.useState(false);

  // The staged file lives in module memory: drop it when the banner goes.
  React.useEffect(() => clearStagedPhoto, []);

  async function retry() {
    if (!file || busy) return;
    setBusy(true);
    try {
      const { error } = await api.v1.employees({ nik }).photo.post({ file });
      if (error) {
        pushToast("error", t.efPhotoFailT, errorMessage(error, t.loginErr));
        return;
      }
    } catch {
      pushToast("error", t.efPhotoFailT, t.efNetworkErr);
      return;
    } finally {
      setBusy(false);
    }
    clearStagedPhoto();
    await queryClient.invalidateQueries({ queryKey: ["employees"] });
    await queryClient.invalidateQueries({ queryKey: ["employee", nik] });
    pushToast("success", t.phoRetried, "");
    nav.replace(editHref);
  }

  function skip() {
    clearStagedPhoto();
    nav.replace(returnTo);
  }

  return (
    <Panel role="status" className="flex items-start gap-3">
      <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" />
      <div className="flex flex-1 flex-col gap-1">
        <p className="font-semibold">{t.phoBannerT}</p>
        <p className="text-sm text-(--text-secondary)">
          {file ? t.phoBannerRetry : t.phoBannerGone}
        </p>
      </div>
      <div className="flex gap-2">
        {file ? (
          <Button
            size="sm"
            onClick={() => void retry()}
            disabled={busy}
            pending={nav.isPending(editHref)}
          >
            {t.phoRetry}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          pending={nav.isPending(returnTo)}
          onClick={skip}
        >
          {t.phoSkip}
        </Button>
      </div>
    </Panel>
  );
}
