/**
 * Sample rows for the Table Toolbar demo page — invented, deterministic, and
 * dated backwards from the day the page is opened so every preset has rows to
 * find. Not production data, and not read from any API.
 */

import { addDays } from "@/lib/date-range";

export type DemoStatus =
  "Fit" | "Istirahat kurang" | "Tidak bekerja" | "Belum isi" | "Terlambat";

export type DemoRow = {
  id: number;
  date: string;
  name: string;
  nik: string;
  dept: string;
  shift: string;
  unit: string | null;
  sleepHours: number | null;
  status: DemoStatus;
};

export const DEMO_DEPTS = ["Mining", "Hauling", "HSE", "Plant", "Engineering"];
export const DEMO_SHIFTS = ["Shift 1", "Shift 2"];
export const DEMO_STATUSES: DemoStatus[] = [
  "Fit",
  "Istirahat kurang",
  "Tidak bekerja",
  "Belum isi",
  "Terlambat",
];

const NAMES = [
  "Agus Salim",
  "Budi Hartono",
  "Citra Lestari",
  "Dedi Kurniawan",
  "Eko Prasetyo",
  "Fajar Nugroho",
  "Gilang Ramadhan",
  "Hendra Wijaya",
  "Indra Gunawan",
  "Joko Susilo",
  "Kurniawati",
  "Lukman Hakim",
  "Maya Sari",
  "Nanda Putra",
  "Oki Setiawan",
  "Putri Ayu",
];
const UNITS = [
  "DT4014",
  "DT4022",
  "DT4031",
  "EX4001",
  "EX4003",
  "GD2010",
  null,
  "DZ3005",
  null,
];

const ROWS = 64;
const DAYS_BACK = 14;

/** The same 64 rows every time for a given day: a tiny linear generator. */
export function demoRows(today: string): DemoRow[] {
  let seed = 7;
  const rnd = (n: number) => {
    seed = (seed * 9301 + 49297) % 233280;
    return Math.floor((seed / 233280) * n);
  };
  return Array.from({ length: ROWS }, (_, i): DemoRow => {
    const roll = rnd(10);
    const status: DemoStatus =
      roll < 6
        ? "Fit"
        : roll < 7
          ? "Istirahat kurang"
          : roll < 8
            ? "Tidak bekerja"
            : roll < 9
              ? "Belum isi"
              : "Terlambat";
    return {
      id: i,
      date: addDays(today, -rnd(DAYS_BACK)),
      name: NAMES[i % NAMES.length] as string,
      nik: String(2201100 + rnd(900) * 7),
      dept: DEMO_DEPTS[rnd(DEMO_DEPTS.length)] as string,
      shift: rnd(2) ? "Shift 1" : "Shift 2",
      unit: UNITS[rnd(UNITS.length)] ?? null,
      sleepHours: status === "Belum isi" ? null : 4 + rnd(5) + rnd(2) / 2,
      status,
    };
  }).sort(
    (a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name)
  );
}
