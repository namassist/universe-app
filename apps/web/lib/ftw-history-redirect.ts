import type { SearchParamsInput } from "@/lib/list-state";

/**
 * The retired history page's place in the list (spec #166): an operator's
 * trail is the list searched to the NIK over the last 30 days, both halves.
 * `?nik=X` keeps meaning that operator; the bare path means everyone.
 */
export function ftwHistoryTarget(input: SearchParamsInput): string {
  const raw = input instanceof URLSearchParams ? input.get("nik") : input.nik;
  const nik = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  const params = new URLSearchParams();
  if (nik) params.set("q", nik);
  params.set("date", "last.30");
  params.set("shift", "all");
  return `/fit-to-work?${params}`;
}
