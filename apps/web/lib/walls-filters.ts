import {
  DEVICE_FILTER_FIELDS_OF_KIND,
  type DeviceFilterField,
  type DeviceKind,
} from "@universe/contracts";

import { operatorsFor, type FilterFieldDef } from "@/lib/filters";
import type { Dict } from "@/lib/i18n/id";

/**
 * The wall lists' filter fields (ADR-0013): the set and the order come from
 * `DEVICE_FILTER_FIELDS_OF_KIND`, the same declaration the API and the URL
 * state read. Every field is a two-valued or small closed choice on a column
 * that is never empty, so each offers only any of / none of. Status, Koneksi,
 * Subjek and Layout are columns of the table; Suara and Tampilan kartu are not
 * shown there, so they sit under Lainnya.
 */
export function wallFilterFields(t: Dict, kind: DeviceKind): FilterFieldDef[] {
  const label = (op: string) =>
    ({ in: t.fltOpIn, notin: t.fltOpNotIn })[op] ?? op;
  const choice = (
    key: DeviceFilterField,
    title: string,
    section: FilterFieldDef["section"],
    options: FilterFieldDef["options"]
  ): FilterFieldDef => ({
    key,
    label: title,
    type: "choice",
    section,
    operators: operatorsFor(
      "choice",
      label,
      (op) => op === "in" || op === "notin"
    ),
    options,
  });
  const byKey: Record<DeviceFilterField, () => FilterFieldDef> = {
    status: () =>
      choice("status", t.thStatus, "column", [
        { value: "active", label: t.stAktif },
        { value: "inactive", label: t.stNonaktif },
      ]),
    connection: () =>
      choice("connection", t.dspConn, "column", [
        { value: "online", label: t.dspFltConnOnline },
        { value: "offline", label: t.dspFltConnOffline },
      ]),
    subject: () =>
      choice("subject", t.dspFltSubject, "column", [
        { value: "fleet", label: t.dspFltSubjectFleet },
        { value: "unit", label: t.dspFltSubjectUnit },
      ]),
    layout: () =>
      choice("layout", t.dspFltLayout, "column", [
        { value: "slideshow", label: t.dspLayoutSlideShort },
        { value: "monitor-2", label: t.dspLayoutMon2Short },
        { value: "monitor-4", label: t.dspLayoutMon4Short },
      ]),
    sound: () =>
      choice("sound", t.dspSoundOn, "other", [
        { value: "yes", label: t.dspFltYes },
        { value: "no", label: t.dspFltNo },
      ]),
    cardLayout: () =>
      choice("cardLayout", t.dspCardLayout, "other", [
        { value: "overlay", label: t.dspCardOverlay },
        { value: "identity", label: t.dspCardIdentity },
      ]),
  };
  const offered: readonly DeviceFilterField[] =
    kind === "fleet"
      ? DEVICE_FILTER_FIELDS_OF_KIND.fleet
      : DEVICE_FILTER_FIELDS_OF_KIND.att;
  return offered.map((key) => byKey[key]());
}
