"use client";

import Link from "next/link";
import {
  ClipboardCheck,
  Fingerprint,
  HardHat,
  HeartPulse,
  Truck,
  UserX,
  type LucideIcon,
} from "lucide-react";

import { REPORT_KINDS, type ReportKind } from "@universe/contracts";

import { menuLabel, reportDescription, reportLabel, useI18n } from "@/lib/i18n";
import { PageTitle } from "@/components/ui/panel";

/** The icon a report is known by, on its card and on its tab. */
export const REPORT_ICONS: Record<ReportKind, LucideIcon> = {
  "equipment-no-operator": Truck,
  "operator-no-equipment": UserX,
  "operator-no-ftw": HeartPulse,
  "operator-no-finger": Fingerprint,
  "final-validation": ClipboardCheck,
  "induction-operators": HardHat,
};

/** One report to choose: a link to its own page. */
function ReportCard({ kind }: { kind: ReportKind }) {
  const { t } = useI18n();
  const Icon = REPORT_ICONS[kind];
  return (
    <Link
      href={`/report/${kind}`}
      className="flex flex-col items-start gap-3 rounded-card p-5 text-left text-(--text-primary) no-underline glass-card transition-[border-color,transform] duration-150 hover:-translate-y-0.5 hover:border-[rgba(0,212,255,.45)] hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <span className="grid size-11 place-items-center rounded-icon border border-(--divider) bg-(--fill-subtle) text-(--text-secondary) [&_svg]:size-5">
        <Icon />
      </span>
      <span className="text-sm font-semibold">{reportLabel(t, kind)}</span>
      <span className="text-xs leading-relaxed text-(--text-secondary)">
        {reportDescription(t, kind)}
      </span>
    </Link>
  );
}

/**
 * The Report menu: the six reports as cards, each with what it is for. A
 * report is read on its own page (`/report/<kind>`, `report-sheet.tsx`).
 */
export function ReportMenu() {
  const { t } = useI18n();

  return (
    <div className="flex flex-col gap-6">
      <PageTitle title={menuLabel(t, "report")} sub={t.rptSub} />

      <section aria-label={t.rptPick}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {REPORT_KINDS.map((k) => (
            <ReportCard key={k} kind={k} />
          ))}
        </div>
      </section>
    </div>
  );
}
