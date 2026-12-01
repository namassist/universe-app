"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import {
  addDays,
  addMonths,
  clickDay,
  inRange,
  monthGrid,
  monthOf,
  monthRange,
  presetRange,
  spanDays,
  type DateMode,
  type DateRange,
  type PresetKey,
  type RangeLabels,
} from "@/lib/date-range";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/* Kalender hand-rolled untuk filter tanggal Table Toolbar — tiga mode:
   `range` dua bulan berdampingan (satu bulan di layar sempit), `day` satu
   bulan dengan sekali klik, `month` grid dua belas bulan. Senin di kiri,
   tanggal setelah `max` dimatikan, hari ini diberi cincin. */

const PRESET_LABEL = {
  today: "ttPreToday",
  last7: "ttPre7",
  last30: "ttPre30",
  thisWeek: "ttPreWeek",
  thisMonth: "ttPreMonth",
} as const satisfies Record<PresetKey, string>;

/** Month and weekday names for the current language, from `Intl`. */
function useRangeLabels(): RangeLabels & {
  weekdays: string[];
  monthTitle: (month: string) => string;
  dayTitle: (day: string) => string;
} {
  const { t, lang } = useI18n();
  return React.useMemo(() => {
    const loc = lang === "en" ? "en-GB" : "id-ID";
    const utc = (y: number, m: number, d = 1) => new Date(Date.UTC(y, m, d));
    const short = new Intl.DateTimeFormat(loc, {
      month: "short",
      timeZone: "UTC",
    });
    const title = new Intl.DateTimeFormat(loc, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    const weekday = new Intl.DateTimeFormat(loc, {
      weekday: "short",
      timeZone: "UTC",
    });
    const full = new Intl.DateTimeFormat(loc, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    return {
      months: Array.from({ length: 12 }, (_, m) =>
        short.format(utc(2026, m)).replace(".", "")
      ),
      // 1 June 2026 is a Monday.
      weekdays: Array.from({ length: 7 }, (_, i) =>
        weekday.format(utc(2026, 5, 1 + i)).replace(".", "")
      ),
      monthTitle: (month: string) => {
        const [y, m] = month.split("-").map(Number) as [number, number];
        return title.format(utc(y, m - 1));
      },
      dayTitle: (day: string) => {
        const [y, m, d] = day.split("-").map(Number) as [
          number,
          number,
          number,
        ];
        return full.format(utc(y, m - 1, d));
      },
      since: t.ttSince,
      until: t.ttUntil,
      pick: t.ttPickDate,
    };
  }, [lang, t]);
}

type CalendarProps = {
  mode: DateMode;
  value: DateRange;
  onChange: (next: DateRange) => void;
  today: string;
  max?: string;
  min?: string;
  /** Presets longer than this are not offered. */
  maxSpanDays?: number;
  presets?: readonly PresetKey[];
  className?: string;
};

function Calendar({
  mode,
  value,
  onChange,
  today,
  max,
  min,
  maxSpanDays,
  presets,
  className,
}: CalendarProps) {
  const { t } = useI18n();
  const out = (day: string) =>
    Boolean((max && day > max) || (min && day < min));
  const shown = presets?.filter((key) => {
    const r = presetRange(key, today);
    const from = r.from as string;
    const to = r.to as string;
    return (
      !out(from) &&
      !out(to) &&
      !(maxSpanDays && spanDays(from, to) > maxSpanDays)
    );
  });

  return (
    <div data-slot="calendar" className={cn("flex flex-col", className)}>
      {mode !== "month" && shown?.length ? (
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {shown.map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => onChange(presetRange(key, today))}
              className="h-7.5 cursor-pointer rounded-lg border border-(--divider) bg-(--fill-subtle) px-2.5 text-xs font-semibold text-(--text-secondary) transition-colors hover:border-[rgba(0,212,255,.45)] hover:text-(--text-primary)"
            >
              {t[PRESET_LABEL[key]]}
            </button>
          ))}
        </div>
      ) : null}
      {mode === "month" ? (
        <MonthPicker
          value={value}
          onChange={onChange}
          today={today}
          out={(month) =>
            Boolean(
              (max && `${month}-01` > max) ||
              (min && (monthRange(month).to as string) < min)
            )
          }
        />
      ) : (
        <DayPicker
          mode={mode}
          value={value}
          onChange={onChange}
          today={today}
          out={out}
        />
      )}
    </div>
  );
}

const navClass =
  "absolute top-0 grid size-8 cursor-pointer place-items-center rounded-lg text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary) [&_svg]:size-4";

function DayPicker({
  mode,
  value,
  onChange,
  today,
  out,
}: {
  mode: "range" | "day";
  value: DateRange;
  onChange: (next: DateRange) => void;
  today: string;
  out: (day: string) => boolean;
}) {
  const { t } = useI18n();
  const labels = useRangeLabels();
  const twin = mode === "range";
  const end = value.to ?? value.from;
  /* The right-hand month holds the chosen end, or today; the left one is the
     month before it, so a fresh range reads backwards from now. */
  const [right, setRight] = React.useState(() => monthOf(end ?? today));
  const months = twin ? [addMonths(right, -1), right] : [right];

  /* A preset can choose a range the visible months do not show; follow it
     (adjusting state during render, not in an effect). */
  const [shownValue, setShownValue] = React.useState(value);
  if (shownValue !== value) {
    setShownValue(value);
    if (end && !months.includes(monthOf(end))) setRight(monthOf(end));
  }

  const [hover, setHover] = React.useState<string | null>(null);
  /** The day arrow keys last moved to: the grid's single tab stop. */
  const [cursor, setCursor] = React.useState<string | null>(null);
  /** A day to focus once it is on screen; cleared when focused, so paging
      months with the buttons never pulls focus back into the grid. */
  const pendingFocus = React.useRef<string | null>(null);
  const gridRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const day = pendingFocus.current;
    if (!day) return;
    const el = gridRef.current?.querySelector<HTMLButtonElement>(
      `[data-day="${day}"]`
    );
    // Below 620px the left month is hidden: a day there is not reachable,
    // so its month becomes the one on screen first.
    if (el && el.offsetParent === null) {
      setRight(monthOf(day));
      return;
    }
    if (!el) return;
    pendingFocus.current = null;
    el.focus();
  }, [cursor, right]);

  // One tab stop for the whole calendar, always in the month that is on
  // screen at every width: where the arrows last were, else the chosen start
  // or today in that month, else its first day.
  const tabStop =
    cursor && months.includes(monthOf(cursor))
      ? cursor
      : value.from && monthOf(value.from) === right
        ? value.from
        : monthOf(today) === right
          ? today
          : `${right}-01`;

  const preview: DateRange =
    twin && value.from && !value.to && hover && hover >= value.from
      ? { from: value.from, to: hover }
      : value;

  function onKey(e: React.KeyboardEvent, day: string) {
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const by = step[e.key];
    if (by === undefined) return;
    e.preventDefault();
    const next = addDays(day, by);
    if (out(next)) return;
    if (monthOf(next) < (months[0] as string)) setRight(addMonths(right, -1));
    else if (monthOf(next) > right) setRight(addMonths(right, 1));
    pendingFocus.current = next;
    setCursor(next);
  }

  return (
    <div
      ref={gridRef}
      className={cn(
        "grid gap-5 px-1 pt-1 pb-2",
        twin && "grid-cols-2 max-[620px]:grid-cols-1"
      )}
      onMouseLeave={() => setHover(null)}
    >
      {months.map((month, i) => {
        const isFirst = i === 0;
        const isLast = i === months.length - 1;
        return (
          <div
            key={month}
            className={cn(twin && isFirst && "max-[620px]:hidden")}
          >
            <div className="relative flex h-8 items-center justify-center text-[13px] font-semibold capitalize">
              <button
                type="button"
                aria-label={t.ttPrevMonth}
                onClick={() => setRight(addMonths(right, -1))}
                className={cn(
                  navClass,
                  "left-0",
                  !isFirst && "hidden max-[620px]:grid"
                )}
              >
                <ChevronLeft />
              </button>
              {labels.monthTitle(month)}
              <button
                type="button"
                aria-label={t.ttNextMonth}
                onClick={() => setRight(addMonths(right, 1))}
                className={cn(navClass, "right-0", !isLast && "hidden")}
              >
                <ChevronRight />
              </button>
            </div>
            <div
              role="group"
              aria-label={labels.monthTitle(month)}
              className="mt-1.5 grid grid-cols-[repeat(7,36px)] gap-y-0.5"
            >
              {labels.weekdays.map((w) => (
                <span
                  key={w}
                  className="grid h-7 place-items-center text-[11px] font-semibold text-(--text-tertiary)"
                >
                  {w}
                </span>
              ))}
              {monthGrid(month).map((day, j) =>
                day ? (
                  <DayCell
                    key={day}
                    day={day}
                    title={labels.dayTitle(day)}
                    range={preview}
                    selected={day === value.from || day === value.to}
                    today={today}
                    disabled={out(day)}
                    tabbable={day === tabStop}
                    onPick={() => {
                      setCursor(day);
                      onChange(clickDay(value, day, mode));
                    }}
                    onHover={() => setHover(day)}
                    onKey={(e) => onKey(e, day)}
                  />
                ) : (
                  <span key={`pad-${j}`} />
                )
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DayCell({
  day,
  title,
  range,
  selected,
  today,
  disabled,
  tabbable,
  onPick,
  onHover,
  onKey,
}: {
  day: string;
  title: string;
  /** What is drawn, including the hover preview of an unfinished range. */
  range: DateRange;
  /** What is chosen — the preview is never announced as pressed. */
  selected: boolean;
  today: string;
  disabled: boolean;
  tabbable: boolean;
  onPick: () => void;
  onHover: () => void;
  onKey: (e: React.KeyboardEvent) => void;
}) {
  const end = range.to ?? range.from;
  const inside = Boolean(
    range.from && end && inRange(day, { from: range.from, to: end })
  );
  const isStart = inside && day === range.from;
  const isEnd = inside && day === end;
  return (
    <button
      type="button"
      data-day={day}
      disabled={disabled}
      tabIndex={tabbable ? 0 : -1}
      aria-pressed={selected}
      aria-label={title}
      onClick={onPick}
      onMouseEnter={onHover}
      onKeyDown={onKey}
      className={cn(
        "group relative h-9 cursor-pointer text-[13px] text-(--text-primary) focus-visible:outline-none disabled:cursor-default disabled:text-(--text-disabled)",
        inside && !isStart && !isEnd && "bg-(--badge-info-fill)",
        isStart &&
          !isEnd &&
          "bg-[linear-gradient(90deg,transparent_50%,var(--badge-info-fill)_50%)]",
        isEnd &&
          !isStart &&
          "bg-[linear-gradient(90deg,var(--badge-info-fill)_50%,transparent_50%)]"
      )}
    >
      <span
        className={cn(
          "relative z-1 mx-auto grid size-8.5 place-items-center rounded-[9px] font-mono group-hover:bg-(--fill-hover-strong) group-focus-visible:outline-2 group-focus-visible:outline-primary group-disabled:group-hover:bg-transparent",
          (isStart || isEnd) &&
            "bg-primary font-bold text-on-cta group-hover:bg-primary",
          day === today &&
            "shadow-[inset_0_0_0_1px_var(--color-primary-bright)]"
        )}
      >
        {Number(day.slice(8))}
      </span>
    </button>
  );
}

function MonthPicker({
  value,
  onChange,
  today,
  out,
}: {
  value: DateRange;
  onChange: (next: DateRange) => void;
  today: string;
  out: (month: string) => boolean;
}) {
  const { t } = useI18n();
  const labels = useRangeLabels();
  const chosen = value.from ? monthOf(value.from) : null;
  const [year, setYear] = React.useState(() =>
    Number((chosen ?? today).slice(0, 4))
  );
  return (
    <div className="w-[264px] px-1 pt-1 pb-2">
      <div className="relative flex h-8 items-center justify-center text-[13px] font-semibold">
        <button
          type="button"
          aria-label={t.ttPrevYear}
          onClick={() => setYear(year - 1)}
          className={cn(navClass, "left-0")}
        >
          <ChevronLeft />
        </button>
        <span className="font-mono">{year}</span>
        <button
          type="button"
          aria-label={t.ttNextYear}
          onClick={() => setYear(year + 1)}
          className={cn(navClass, "right-0")}
        >
          <ChevronRight />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {labels.months.map((name, m) => {
          const month = `${year}-${String(m + 1).padStart(2, "0")}`;
          const on = month === chosen;
          return (
            <button
              key={month}
              type="button"
              disabled={out(month)}
              aria-pressed={on}
              onClick={() => onChange(monthRange(month))}
              className={cn(
                "h-10 cursor-pointer rounded-[9px] text-[13px] text-(--text-primary) capitalize hover:bg-(--fill-hover-strong) focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-default disabled:text-(--text-disabled) disabled:hover:bg-transparent",
                on && "bg-primary font-bold text-on-cta hover:bg-primary",
                monthOf(today) === month &&
                  !on &&
                  "shadow-[inset_0_0_0_1px_var(--color-primary-bright)]"
              )}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export { Calendar, useRangeLabels };
