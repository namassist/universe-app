"use client";

import { useI18n } from "@/lib/i18n";
import type { LeaderboardRow } from "@/lib/queries/leaderboard";

import { sleepFigure } from "./leaderboard-rows";

/** A row's average sleep, on the table and the podium alike. */
export function SleepAverage({ row }: { row: LeaderboardRow }) {
  const { t, lang } = useI18n();
  const { text, exempt } = sleepFigure(row, lang);
  if (!exempt) return <>{text}</>;
  return (
    <span title={t.lbNotObliged} className="cursor-help">
      <span aria-hidden>{text}</span>
      <span className="sr-only">{t.lbNotObliged}</span>
    </span>
  );
}
