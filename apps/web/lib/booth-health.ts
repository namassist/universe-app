import type { Dict } from "./i18n";

/**
 * How a booth's health (`apps/api/src/fingerprint-health.ts`) reads on screen.
 *
 * One table for the registry page and the monitoring wall, so the two can
 * never word the same booth differently. "Printer mati" is kept apart from
 * "Offline" on purpose: the machine still records the tap, and whoever walks
 * over needs to know it is the printer they are looking for.
 */

export type BoothHealth =
  | "ready"
  | "offline"
  | "printer_offline"
  | "printer_inactive"
  | "no_printer"
  | "unchecked";

type View = {
  /** Read through `t` — the same words on both screens, in either language. */
  label: keyof Dict;
  /** A `Badge` variant. A setting (no printer, printer off) is amber; an outage is red. */
  variant: "success" | "danger" | "warning" | "neutral";
};

const VIEWS: Record<BoothHealth, View> = {
  ready: { label: "bhReady", variant: "success" },
  offline: { label: "bhOffline", variant: "danger" },
  printer_offline: { label: "bhPrinterOff", variant: "danger" },
  printer_inactive: { label: "bhPrinterInactive", variant: "warning" },
  no_printer: { label: "bhNoPrinter", variant: "warning" },
  /* Not yet probed — never called dead before anybody has asked. */
  unchecked: { label: "bhUnchecked", variant: "neutral" },
};

export const boothHealthView = (health: BoothHealth): View => VIEWS[health];

/** Anything short of ready means a tap here does not become a slip. */
export const isBoothProblem = (health: BoothHealth): boolean =>
  health !== "ready";

/**
 * The registry page's readiness choices, as tags a machine carries.
 *
 * A dead machine and a dead printer are separate choices rather than one
 * "online on one side only": they send a technician to different devices. A
 * missing or switched-off printer is one choice — a setting, not an outage.
 * "problem" is the four details together, so a machine with a detail carries
 * "problem" too, and the toolbar's "adalah" and "bukan" read either.
 */
export type Readiness =
  "ready" | "problem" | "offline" | "printer_offline" | "setting" | "unchecked";

export const READINESS_OPTIONS: {
  value: Readiness;
  label: keyof Dict;
  /** Listed under the "Rincian masalah" heading. */
  detail?: true;
}[] = [
  { value: "ready", label: "bhReady" },
  { value: "problem", label: "bhfProblem" },
  { value: "offline", label: "bhfOffline", detail: true },
  { value: "printer_offline", label: "bhPrinterOff", detail: true },
  { value: "setting", label: "bhfSetting", detail: true },
  { value: "unchecked", label: "bhUnchecked", detail: true },
];

/** The detail choice each problem health falls under. */
const DETAIL: Record<Exclude<BoothHealth, "ready">, Readiness> = {
  offline: "offline",
  printer_offline: "printer_offline",
  printer_inactive: "setting",
  no_printer: "setting",
  unchecked: "unchecked",
};

/** The readiness choices a machine matches. */
export function readinessTags(machine: {
  active: boolean;
  health: BoothHealth;
}): Readiness[] {
  /* An inactive machine is not probed, so it has no readiness to match. */
  if (!machine.active) return [];
  if (machine.health === "ready") return ["ready"];
  return ["problem", DETAIL[machine.health]];
}
