"use client";

import * as React from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";

import type { CalendarLabels } from "@/lib/filters";
import { cn } from "@/lib/utils";

import {
  addDays,
  clampMonth,
  clickDay,
  dayMark,
  focusInView,
  isDisabled,
  monthGrid,
  monthOf,
  monthOutOfRange,
  sameDayIn,
  shiftMonth,
  stepMonthPicker,
  stepOf,
  yearOutOfRange,
  type Month,
  type Selection,
} from "./calendar-model";

/*
 * A two-month calendar for picking one day or a range (`single`: one day only),
 * with a column of
 * presets the caller supplies. It knows no data and no language: month and day
 * names, the hint and the aria labels come in as props, and the click logic is
 * `calendar-model.ts`. Apply and clear live in the caller (the filter editor's
 * Terapkan), so this only reports the selection and the chosen preset.
 *
 * Keyboard: Tab enters the grid on one day; arrows move by a day or a week,
 * Home/End to the week's ends, PageUp/PageDown by a month; Enter or Space
 * picks. The months follow the focus.
 *
 * A month's title opens the month grid in place of the two months: a year
 * stepper over twelve months, walked with the arrows (Home/End to the year's
 * ends). Picking a month shows it where its title was and puts the focus back
 * on a day of it; Escape goes back to the days, claimed so the popover around
 * stays open. Months and years with no day inside min/max cannot be
 * picked. The panes are keyed by position, not by month, so the arrow that
 * was pressed survives the move and keeps the focus.
 */

/** The month grid, open for the pane whose title opened it. */
type Picker = { pane: number; at: Month };

export type { CalendarLabels };

export type CalendarPreset = { value: string; label: string };

function Calendar({
  single,
  selection,
  onSelectionChange,
  presets = [],
  activePreset = null,
  onPreset,
  min,
  max,
  today,
  labels,
  className,
}: {
  /** Picks one day, never a range. */
  single?: boolean;
  selection: Selection;
  onSelectionChange: (next: Selection) => void;
  presets?: readonly CalendarPreset[];
  /** The preset that is on now, highlighted. */
  activePreset?: string | null;
  onPreset?: (value: string) => void;
  /** ISO dates; days outside them cannot be picked. */
  min?: string;
  max?: string;
  /** An ISO date marked as today, and where the view opens with no selection. */
  today?: string;
  labels: CalendarLabels;
  className?: string;
}) {
  const anchor = selection.start ?? today ?? "1970-01-01";
  const [view, setView] = React.useState<Month>(monthOf(anchor));
  const [focus, setFocus] = React.useState<string>(anchor);
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [picker, setPicker] = React.useState<Picker | null>(null);
  // What takes the real focus once the next render is on screen: a day after
  // a keyboard move or a picked month, a month as the grid opens or walks, a
  // title as Escape closes it. Set only beside a state change, so it is spent.
  const focusNext = React.useRef<string | null>(null);

  React.useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    rootRef.current?.querySelector<HTMLElement>(target)?.focus();
  }, [focus, view, picker]);

  const dayTarget = (iso: string) => `[data-iso="${iso}"]:not([data-out])`;
  const monthTarget = (m: Month) => `[data-month="${m.year}-${m.month}"]`;

  /** The arrows: the months move, the focus stays on a month shown. */
  const page = (n: number) => {
    const next = shiftMonth(view, n);
    setView(next);
    setFocus((f) => focusInView(f, next, min, max));
  };

  const openPicker = (pane: number) => {
    // Clamped: the day arrows can take the view past the bounds.
    const at = clampMonth(shiftMonth(view, pane), min, max);
    focusNext.current = monthTarget(at);
    setPicker({ pane, at });
  };

  const pickMonth = (m: Month) => {
    if (!picker || monthOutOfRange(m, min, max)) return;
    const day = sameDayIn(focus, m, min, max);
    focusNext.current = dayTarget(day);
    setView(shiftMonth(m, -picker.pane));
    setFocus(day);
    setPicker(null);
  };

  const onMonthKey = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!picker) return;
    const to = stepMonthPicker(picker.at, e.key);
    if (!to) return;
    e.preventDefault();
    if (yearOutOfRange(to.year, min, max)) return;
    focusNext.current = monthTarget(to);
    setPicker({ ...picker, at: to });
  };

  /* Escape in the month grid goes back to the days. Claimed, so neither the
     filter editor nor `DropMenuWrap` closes the popover. */
  const onPickerKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || !picker) return;
    e.preventDefault();
    e.stopPropagation();
    focusNext.current = `[data-pick-title="${picker.pane}"]`;
    setPicker(null);
  };

  const move = (iso: string) => {
    if (iso === focus) return; // clamped at a bound: nothing renders
    focusNext.current = dayTarget(iso);
    setFocus(iso);
    const m = monthOf(iso);
    const at = (v: Month) => v.year * 12 + v.month;
    if (at(m) < at(view)) setView(m);
    else if (at(m) > at(view) + 1) setView(shiftMonth(m, -1));
  };

  const onKey = (e: React.KeyboardEvent<HTMLButtonElement>, iso: string) => {
    const dow = (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
    const step: Record<string, string> = {
      ArrowLeft: addDays(iso, -1),
      ArrowRight: addDays(iso, 1),
      ArrowUp: addDays(iso, -7),
      ArrowDown: addDays(iso, 7),
      Home: addDays(iso, -dow),
      End: addDays(iso, 6 - dow),
      PageUp: sameDayIn(iso, shiftMonth(monthOf(iso), -1), min, max),
      PageDown: sameDayIn(iso, shiftMonth(monthOf(iso), 1), min, max),
    };
    const to = step[e.key];
    if (!to) return;
    e.preventDefault();
    move(to);
  };

  const shown = [view, shiftMonth(view, 1)];
  const stepKey = stepOf(selection);

  return (
    <div
      ref={rootRef}
      data-slot="calendar"
      className={cn("flex gap-4", className)}
    >
      {presets.length ? (
        <div
          role="group"
          className="flex w-44 flex-none flex-col gap-1 border-r border-(--divider) pr-3"
        >
          {presets.map((p) => (
            <button
              key={p.value}
              type="button"
              aria-pressed={activePreset === p.value}
              onClick={() => onPreset?.(p.value)}
              className={cn(
                "h-9 cursor-pointer rounded-lg px-3 text-left text-[13px] font-medium whitespace-nowrap text-(--text-secondary) hover:bg-(--fill-hover) hover:text-(--text-primary) focus-visible:outline-2 focus-visible:outline-primary",
                activePreset === p.value &&
                  "border border-(--badge-info-border) bg-(--badge-info-fill) text-(--text-primary)"
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        {picker ? (
          <MonthPicker
            picker={picker}
            shown={shown[picker.pane]!}
            today={today}
            min={min}
            max={max}
            labels={labels}
            onYear={(n) =>
              setPicker({
                ...picker,
                at: { year: picker.at.year + n, month: picker.at.month },
              })
            }
            onPick={pickMonth}
            onKey={onMonthKey}
            onPanelKey={onPickerKey}
          />
        ) : (
          <div className="flex gap-6">
            {shown.map((m, i) => (
              // Keyed by position: a month key would swap the pane, and with it
              // the arrow just pressed, losing its focus.
              <div key={i} className="w-56">
                <div className="mb-2 flex h-8 items-center justify-between">
                  {i === 0 ? (
                    <NavButton label={labels.prev} onClick={() => page(-1)}>
                      <ChevronLeft />
                    </NavButton>
                  ) : (
                    <span className="size-8" />
                  )}
                  <button
                    type="button"
                    data-pick-title={i}
                    aria-label={labels.pickMonth(
                      `${labels.months[m.month]} ${m.year}`
                    )}
                    onClick={() => openPicker(i)}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-[13px] font-semibold text-(--text-primary) hover:bg-(--fill-hover) focus-visible:outline-2 focus-visible:outline-primary [&_svg]:size-3.5 [&_svg]:text-(--text-tertiary)"
                  >
                    <span aria-live="polite">
                      {labels.months[m.month]} {m.year}
                    </span>
                    <ChevronDown aria-hidden />
                  </button>
                  {i === 1 ? (
                    <NavButton label={labels.next} onClick={() => page(1)}>
                      <ChevronRight />
                    </NavButton>
                  ) : (
                    <span className="size-8" />
                  )}
                </div>
                <div
                  role="grid"
                  aria-label={`${labels.months[m.month]} ${m.year}`}
                >
                  <div role="row" className="grid grid-cols-7">
                    {labels.days.map((d) => (
                      <span
                        key={d}
                        role="columnheader"
                        className="grid h-8 place-items-center text-[11px] font-medium text-(--text-tertiary)"
                      >
                        {d}
                      </span>
                    ))}
                  </div>
                  {monthGrid(m).map((week) => (
                    <div
                      key={week[0]!.iso}
                      role="row"
                      className="grid grid-cols-7"
                    >
                      {week.map((c) => {
                        if (!c.inMonth)
                          return (
                            <span
                              key={c.iso}
                              role="gridcell"
                              data-iso={c.iso}
                              data-out=""
                              className="h-8"
                            />
                          );
                        const mark = dayMark(selection, c.iso);
                        const off = isDisabled(c.iso, min, max);
                        const chosen = mark.start || mark.end;
                        return (
                          <span key={c.iso} role="gridcell" className="grid">
                            <button
                              type="button"
                              data-iso={c.iso}
                              disabled={off}
                              tabIndex={c.iso === focus ? 0 : -1}
                              aria-pressed={chosen || mark.inside}
                              aria-current={
                                c.iso === today ? "date" : undefined
                              }
                              onFocus={() => setFocus(c.iso)}
                              onKeyDown={(e) => onKey(e, c.iso)}
                              onClick={() => {
                                setFocus(c.iso);
                                onSelectionChange(
                                  clickDay(selection, c.iso, min, max, single)
                                );
                              }}
                              className={cn(
                                "h-8 cursor-pointer text-[13px] text-(--text-primary) hover:bg-(--fill-hover) focus-visible:outline-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:text-(--text-disabled) disabled:hover:bg-transparent",
                                c.iso === today &&
                                  "font-bold text-primary-bright",
                                mark.inside &&
                                  "bg-(--badge-info-fill) hover:bg-(--badge-info-fill)",
                                chosen &&
                                  "rounded-lg bg-(image:--gradient-cta) font-bold text-on-cta hover:bg-(image:--gradient-cta)"
                              )}
                            >
                              {c.day}
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <p
          aria-live="polite"
          className="text-[12px] text-(--text-tertiary)"
          data-step={stepKey}
        >
          {(single && labels.hint.day) || labels.hint[stepKey]}
        </p>
      </div>
    </div>
  );
}

/* A stepper arrow. `disabled` is `aria-disabled`, not the attribute: an arrow
   that reaches the bound as it is pressed keeps the focus. */
function NavButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      className="grid size-8 cursor-pointer place-items-center rounded-lg border border-(--divider) bg-(--fill-subtle) text-(--text-primary) hover:bg-(--fill-hover-strong) focus-visible:outline-2 focus-visible:outline-primary aria-disabled:cursor-not-allowed aria-disabled:text-(--text-disabled) aria-disabled:hover:bg-(--fill-subtle) [&_svg]:size-4"
    >
      {children}
    </button>
  );
}

/* The month grid: a year stepper over the twelve months, the size of the two
   month panes it stands in for. One month is a tab stop; the arrows walk. */
function MonthPicker({
  picker,
  shown,
  today,
  min,
  max,
  labels,
  onYear,
  onPick,
  onKey,
  onPanelKey,
}: {
  picker: Picker;
  /** The month the opening pane showed, marked as current. */
  shown: Month;
  today?: string;
  min?: string;
  max?: string;
  labels: CalendarLabels;
  onYear: (n: number) => void;
  onPick: (m: Month) => void;
  onKey: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
  onPanelKey: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  const { year } = picker.at;
  const now = today ? monthOf(today) : null;
  return (
    <div className="w-118" onKeyDown={onPanelKey}>
      <div className="mb-2 flex h-8 items-center justify-between">
        <NavButton
          label={labels.prevYear}
          disabled={yearOutOfRange(year - 1, min, max)}
          onClick={() => onYear(-1)}
        >
          <ChevronLeft />
        </NavButton>
        <span
          aria-live="polite"
          className="text-[13px] font-semibold text-(--text-primary)"
        >
          {year}
        </span>
        <NavButton
          label={labels.nextYear}
          disabled={yearOutOfRange(year + 1, min, max)}
          onClick={() => onYear(1)}
        >
          <ChevronRight />
        </NavButton>
      </div>
      <div
        role="group"
        aria-label={String(year)}
        className="grid h-56 grid-cols-3 grid-rows-4 gap-2"
      >
        {labels.months.map((name, month) => {
          const m = { year, month };
          const out = monthOutOfRange(m, min, max);
          const current = shown.year === year && shown.month === month;
          const isNow = now?.year === year && now.month === month;
          return (
            <button
              key={name}
              type="button"
              data-month={`${year}-${month}`}
              aria-disabled={out || undefined}
              aria-current={current || undefined}
              tabIndex={picker.at.month === month ? 0 : -1}
              onClick={() => onPick(m)}
              onKeyDown={onKey}
              className={cn(
                "cursor-pointer rounded-lg text-[13px] text-(--text-primary) hover:bg-(--fill-hover) focus-visible:outline-2 focus-visible:outline-primary",
                isNow && "font-bold text-primary-bright",
                current &&
                  "border border-(--badge-info-border) bg-(--badge-info-fill) hover:bg-(--badge-info-fill)",
                out &&
                  "cursor-not-allowed text-(--text-disabled) hover:bg-transparent"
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

export { Calendar };
