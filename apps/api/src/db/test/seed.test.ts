/**
 * The seeded roles that are decisions rather than data entry. A seed only
 * creates a role that is absent, so whatever ships here is what every new
 * installation, and every installation that runs `db:bootstrap` after the
 * role is added, starts from.
 */

import { expect, test } from "bun:test";

import { ROLE_SEEDS, grantsOf } from "../seed";

test("Pengawas Lapangan reads the muster across the site and changes nothing", () => {
  // Owner, 2026-10-17 (docs/prd.md, Mobile app → Pengawas Lapangan).
  const pengawas = ROLE_SEEDS.find((r) => r.slug === "pengawas-lapangan");
  expect(pengawas).toBeDefined();
  expect(pengawas!.scope).toBe("all");
  expect(pengawas!.locked).toBe(false);
  expect(pengawas!.manage).toEqual([]);
  const view: string[] = [...pengawas!.view];
  expect(view.sort()).toEqual(
    [
      "dashboard",
      "fleet-allocation",
      "notifications",
      "report",
      "scan-id",
      "unit-status",
    ].sort()
  );
});

test("Admin reads the catalogues the employee form needs and manages positions", () => {
  // Owner, 2026-12-11: the add/edit employee form reads six catalogues.
  const admin = ROLE_SEEDS.find((r) => r.slug === "admin");
  expect(admin).toBeDefined();
  expect(admin!.scope).toBe("dept");
  const view: string[] = admin!.view;
  for (const slug of [
    "perusahaan",
    "departemen",
    "mess",
    "simper",
    "kode-simper",
  ])
    expect(view).toContain(slug);
  const manage: string[] = admin!.manage;
  expect(manage).toContain("jabatan");
  // Only positions are his to write; the other catalogues stay read-only.
  expect(manage).not.toContain("departemen");
  expect(manage).not.toContain("perusahaan");
});

test("no role is granted the same menu twice, so the seed runs on an empty database", () => {
  // One INSERT … ON CONFLICT DO UPDATE per role cannot touch a row twice, and
  // Manajer listed roster-data under both view and manage: the first seed of a
  // fresh database failed on it. Where both are listed, manage wins.
  for (const role of ROLE_SEEDS) {
    const slugs = grantsOf(role).map((g) => g.menuSlug);
    expect({ role: role.slug, slugs: slugs.length }).toEqual({
      role: role.slug,
      slugs: new Set(slugs).size,
    });
  }
  const manajer = ROLE_SEEDS.find((r) => r.slug === "manajer")!;
  expect(
    grantsOf(manajer).find((g) => g.menuSlug === "roster-data")?.mode
  ).toBe("manage");
});
