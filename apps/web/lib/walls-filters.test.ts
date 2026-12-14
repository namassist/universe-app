import { describe, expect, test } from "bun:test";

import {
  CARD_LAYOUTS,
  DEVICE_CONNECTIONS,
  DEVICE_FILTER_FIELDS_OF_KIND,
  DEVICE_SOUNDS,
  DEVICE_STATUSES,
  DISPLAY_LAYOUTS,
  DISPLAY_SUBJECTS,
} from "@universe/contracts";

import { menuSections } from "@/lib/filters";
import { id } from "@/lib/i18n/id";

import { wallFilterFields } from "./walls-filters";

const sectionsOf = (kind: "att" | "fleet") =>
  menuSections(wallFilterFields(id, kind), {}).map((s) => ({
    section: s.section,
    keys: s.fields.map((f) => f.key),
  }));
const field = (kind: "att" | "fleet", key: string) =>
  wallFilterFields(id, kind).find((f) => f.key === key)!;

describe("Display Attendance's filter menu", () => {
  test("offers Status and Koneksi as columns, and Suara under Lainnya", () => {
    expect(sectionsOf("att")).toEqual([
      { section: "column", keys: ["status", "connection"] },
      { section: "other", keys: ["sound"] },
    ]);
  });

  test("declares the fields the contracts list for the kind, in that order", () => {
    expect(wallFilterFields(id, "att").map((f) => f.key)).toEqual([
      ...DEVICE_FILTER_FIELDS_OF_KIND.att,
    ]);
  });
});

describe("Display Fleet's filter menu", () => {
  test("adds Subjek and Layout as columns and Tampilan kartu under Lainnya", () => {
    expect(sectionsOf("fleet")).toEqual([
      {
        section: "column",
        keys: ["status", "connection", "subject", "layout"],
      },
      { section: "other", keys: ["sound", "cardLayout"] },
    ]);
  });

  test("declares the fields the contracts list for the kind, in that order", () => {
    expect(wallFilterFields(id, "fleet").map((f) => f.key)).toEqual([
      ...DEVICE_FILTER_FIELDS_OF_KIND.fleet,
    ]);
  });
});

describe("the fields' values, as the API declares them", () => {
  const cases: [string, readonly string[], string[]][] = [
    ["status", DEVICE_STATUSES, ["Aktif", "Nonaktif"]],
    ["connection", DEVICE_CONNECTIONS, ["Online", "Offline"]],
    ["sound", DEVICE_SOUNDS, ["Ya", "Tidak"]],
    ["subject", DISPLAY_SUBJECTS, ["Formasi", "Unit"]],
    ["layout", DISPLAY_LAYOUTS, ["Slideshow", "Monitor 2", "Monitor 4"]],
    ["cardLayout", CARD_LAYOUTS, ["Overlay", "Identity"]],
  ];

  for (const [key, values, labels] of cases)
    test(`${key} is any of / none of ${labels.join(" and ")}`, () => {
      const f = field("fleet", key);
      expect(f.type).toBe("choice");
      expect(f.operators.map((o) => o.value)).toEqual(["in", "notin"]);
      expect(f.options!.map((o) => o.value)).toEqual([...values]);
      expect(f.options!.map((o) => o.label)).toEqual(labels);
    });

  test("a field is the same on both screens", () => {
    for (const key of ["status", "connection", "sound"])
      expect(field("att", key)).toEqual(field("fleet", key));
  });

  test("the labels are the columns' and the form's own words", () => {
    expect(wallFilterFields(id, "fleet").map((f) => f.label)).toEqual([
      "Status",
      "Koneksi",
      "Subjek",
      "Layout",
      "Suara",
      "Tampilan kartu",
    ]);
  });
});
