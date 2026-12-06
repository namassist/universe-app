"use client";

import * as React from "react";
import { Globe, Image as ImageIcon, Rows3 } from "lucide-react";

import type { AccessMode } from "@/lib/access";
import { useI18n } from "@/lib/i18n";
import {
  useTheme,
  type ThemePref,
} from "@/components/providers/theme-provider";
import { Button } from "@/components/ui/button";
import { Dropzone } from "@/components/ui/dropzone";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { PageTitle, Panel, SectionTitle } from "@/components/ui/panel";
import { Segmented, SegmentedButton } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";

import { AndroidReleasesTab } from "./setting-android";

type SettingTab = "app" | "android";

export function SettingMenu({ mode }: { mode: AccessMode }) {
  const { t } = useI18n();
  const canW = mode === "manage";
  const [tab, setTab] = React.useState<SettingTab>("app");

  const tabs: { key: SettingTab; label: string }[] = [
    { key: "app", label: t.stTabApp },
    { key: "android", label: t.stTabAndroid },
  ];

  /** Arrow keys move between tabs, as the WAI-ARIA tabs pattern expects. */
  function onTabKey(e: React.KeyboardEvent<HTMLDivElement>) {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = tabs.findIndex((o) => o.key === tab);
    const next = tabs[(at + step + tabs.length) % tabs.length]!.key;
    setTab(next);
    document.getElementById(`st-tab-${next}`)?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={t.navSettings} sub={t.stSub} />
      <Segmented
        variant="tabs"
        role="tablist"
        aria-label={t.navSettings}
        onKeyDown={onTabKey}
      >
        {tabs.map((o) => (
          <SegmentedButton
            key={o.key}
            id={`st-tab-${o.key}`}
            type="button"
            role="tab"
            aria-selected={tab === o.key}
            aria-controls={`st-panel-${o.key}`}
            tabIndex={tab === o.key ? 0 : -1}
            active={tab === o.key}
            onClick={() => setTab(o.key)}
          >
            {o.label}
          </SegmentedButton>
        ))}
      </Segmented>
      <div
        role="tabpanel"
        id={`st-panel-${tab}`}
        aria-labelledby={`st-tab-${tab}`}
      >
        {tab === "app" ? (
          <AppTab canW={canW} />
        ) : (
          <AndroidReleasesTab canW={canW} />
        )}
      </div>
    </div>
  );
}

function AppTab({ canW }: { canW: boolean }) {
  const { t } = useI18n();
  const { pushToast } = useToast();
  const { pref, setTheme } = useTheme();

  const [name, setName] = React.useState("UNIVERSE");
  const [desc, setDesc] = React.useState(
    "Unggul Network for Integrated Vehicle Resource Smart Ecosystem"
  );
  const [logoName, setLogoName] = React.useState("");
  const [logoDrag, setLogoDrag] = React.useState(false);
  const [favName, setFavName] = React.useState("");
  const [favDrag, setFavDrag] = React.useState(false);
  const logoRef = React.useRef<HTMLInputElement>(null);
  const favRef = React.useRef<HTMLInputElement>(null);

  const themeOpts: { key: ThemePref; label: string }[] = [
    { key: "system", label: t.themeSystem },
    { key: "light", label: t.themeLight },
    { key: "dark", label: t.themeDark },
  ];

  return (
    <Panel className="max-w-[760px]">
      <SectionTitle>
        <Rows3 />
        {t.stTabApp}
      </SectionTitle>
      <FormGrid>
        <Field
          label={t.stAppName}
          htmlFor="st-name"
          required
          helper={t.stAppNameHelp}
        >
          <Input
            id="st-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label={t.stTheme} helper={t.stThemeHelp}>
          <Segmented role="group" aria-label={t.stTheme}>
            {themeOpts.map((o) => (
              <SegmentedButton
                key={o.key}
                type="button"
                active={pref === o.key}
                onClick={() => setTheme(o.key)}
              >
                {o.label}
              </SegmentedButton>
            ))}
          </Segmented>
        </Field>
        <Field className="col-span-full" label={t.stAppDesc} htmlFor="st-desc">
          <Textarea
            id="st-desc"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
        </Field>
        <Field label={t.stLogo}>
          <Dropzone
            icon={<ImageIcon />}
            title={logoName || t.stLogoPh}
            hint="PNG/SVG · 1:1"
            className="p-4"
            onPick={() => logoRef.current?.click()}
            onDropFile={setLogoName}
            dragging={logoDrag}
            onDragChange={setLogoDrag}
            aria-label={t.stLogo}
          />
          <input
            ref={logoRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => setLogoName(e.target.files?.[0]?.name ?? "")}
          />
        </Field>
        <Field label={t.stFavicon}>
          <Dropzone
            icon={<Globe />}
            title={favName || t.stFavPh}
            hint="ICO/PNG · 32×32"
            className="p-4"
            onPick={() => favRef.current?.click()}
            onDropFile={setFavName}
            dragging={favDrag}
            onDragChange={setFavDrag}
            aria-label={t.stFavicon}
          />
          <input
            ref={favRef}
            type="file"
            accept="image/*,.ico"
            className="hidden"
            onChange={(e) => setFavName(e.target.files?.[0]?.name ?? "")}
          />
        </Field>
      </FormGrid>
      <div className="mt-5 flex justify-end">
        {canW ? (
          <Button onClick={() => pushToast("success", t.stSavedT, t.stSavedD)}>
            {t.stSave}
          </Button>
        ) : null}
      </div>
    </Panel>
  );
}
