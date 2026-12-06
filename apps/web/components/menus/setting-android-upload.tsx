"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Smartphone, Upload } from "lucide-react";

import { errorMessage, isStatus } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  mobileReleasesKey,
  uploadRelease,
} from "@/lib/queries/mobile-releases";
import { Button } from "@/components/ui/button";
import { Checkbox, ToggleRow } from "@/components/ui/checkbox";
import { Dropzone } from "@/components/ui/dropzone";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { Panel, SectionTitle } from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/components/ui/toast";

import { apkProblem, fmtBytes } from "./setting-android-rules";

/**
 * Uploading a release. Only the file, its notes and whether it is mandatory
 * are asked: the version and build number come out of the APK on the server,
 * which is the point (owner, 2026-12-05).
 */
export function AndroidUploadPanel() {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [file, setFile] = React.useState<File | null>(null);
  const [fileErr, setFileErr] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState("");
  const [mandatory, setMandatory] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const upload = useMutation({
    mutationFn: (input: { file: File; mandatory: boolean; notes: string }) =>
      uploadRelease(input, setProgress),
    onSuccess: async (release) => {
      await queryClient.invalidateQueries({ queryKey: mobileReleasesKey });
      pushToast(
        "success",
        t.avUploadedT,
        `${release.versionName} (${t.avBuild} ${release.versionCode})`
      );
      setFile(null);
      setNotes("");
      setMandatory(false);
    },
    // A 413 comes from the proxy in front of the API, as HTML, with no
    // message of ours to show.
    onError: (error) =>
      pushToast(
        "error",
        t.avUploadT,
        isStatus(error, 413) ? t.avErrSize : errorMessage(error, t.loginErr)
      ),
    onSettled: () => setProgress(0),
  });

  function pick(picked: File) {
    const problem = apkProblem(picked);
    if (problem) {
      // The refused file is not kept, so the zone never names a file the
      // error is not about.
      setFile(null);
      setFileErr(problem === "type" ? t.avErrType : t.avErrSize);
      return;
    }
    setFileErr(null);
    setFile(picked);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setFileErr(t.avErrRequired);
      return;
    }
    upload.mutate({ file, mandatory, notes });
  }

  const busy = upload.isPending;

  return (
    <Panel>
      <SectionTitle>
        <Upload />
        {t.avUploadT}
      </SectionTitle>
      <p className="mb-4 text-sm text-(--text-secondary)">{t.avUploadHelp}</p>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <Field
          label={t.avFile}
          required
          error={!!fileErr}
          errorMessage={fileErr ?? undefined}
        >
          <Dropzone
            icon={<Smartphone />}
            title={file ? file.name : t.avDropTitle}
            hint={file ? fmtBytes(file.size) : t.avDropHint}
            className="p-4"
            onPick={() => !busy && fileRef.current?.click()}
            onDropFile={(_name, dropped) => !busy && pick(dropped)}
            dragging={dragging}
            onDragChange={setDragging}
            aria-label={t.avFile}
          />
          <input
            ref={fileRef}
            type="file"
            accept=".apk,application/vnd.android.package-archive"
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) pick(picked);
              e.target.value = "";
            }}
          />
        </Field>

        <Field label={t.avNotes} htmlFor="av-notes">
          <Textarea
            id="av-notes"
            value={notes}
            maxLength={2000}
            placeholder={t.avNotesPh}
            disabled={busy}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>

        <div>
          <ToggleRow htmlFor="av-mandatory">
            <Checkbox
              id="av-mandatory"
              checked={mandatory}
              disabled={busy}
              onChange={(e) => setMandatory(e.target.checked)}
            />
            {t.avMandatory}
          </ToggleRow>
          <p className="mt-1 ml-6 text-xs text-(--text-tertiary)">
            {t.avMandatoryHelp}
          </p>
        </div>

        {busy ? (
          <div className="flex items-center gap-3">
            <Progress value={progress} className="flex-1" />
            <span className="w-12 text-right text-xs text-(--text-secondary) tabular-nums">
              {Math.round(progress)}%
            </span>
          </div>
        ) : null}

        <div className="flex justify-end">
          <Button type="submit" disabled={busy}>
            <Upload />
            {busy ? t.avUploading : t.avUpload}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
