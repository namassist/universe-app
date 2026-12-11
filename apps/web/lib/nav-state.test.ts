import { describe, expect, test } from "bun:test";

import {
  activePath,
  groupOpenFor,
  isClickIgnored,
  isHighlighted,
  PENDING_CEILING_MS,
  pendingExpired,
  type NavTree,
} from "./nav-state";

const TREE: NavTree = [
  { kind: "item", slug: "dashboard" },
  { kind: "item", slug: "employees" },
  {
    kind: "group",
    key: "roster",
    children: [{ slug: "roster-data" }, { slug: "attendance" }],
  },
  {
    kind: "group",
    key: "master",
    children: [{ slug: "perusahaan" }, { slug: "database-unit" }],
  },
  { kind: "item", slug: "setting" },
];

describe("isHighlighted", () => {
  test("a top-level item lights on its own path", () => {
    expect(isHighlighted("employees", "/employees")).toBe(true);
    expect(isHighlighted("dashboard", "/employees")).toBe(false);
  });

  test("a child item lights on its own path", () => {
    expect(isHighlighted("perusahaan", "/perusahaan")).toBe(true);
    expect(isHighlighted("database-unit", "/perusahaan")).toBe(false);
  });

  test("a sub-page (detail, edit, import) lights its parent menu", () => {
    expect(isHighlighted("employees", "/employees/new")).toBe(true);
    expect(isHighlighted("employees", "/employees/42/edit")).toBe(true);
    expect(isHighlighted("database-unit", "/database-unit/import")).toBe(true);
  });

  test("a path outside every menu lights nothing", () => {
    const slugs = ["dashboard", "employees", "roster-data", "perusahaan"];
    for (const slug of slugs) {
      expect(isHighlighted(slug, "/somewhere-else")).toBe(false);
      expect(isHighlighted(slug, "/")).toBe(false);
    }
  });
});

describe("groupOpenFor", () => {
  test("a child's path opens its group", () => {
    expect(groupOpenFor(TREE, "/roster-data")).toBe("roster");
    expect(groupOpenFor(TREE, "/perusahaan")).toBe("master");
  });

  test("a child's sub-page keeps its group open", () => {
    expect(groupOpenFor(TREE, "/database-unit/import")).toBe("master");
    expect(groupOpenFor(TREE, "/attendance/7")).toBe("roster");
  });

  test("a top-level item opens no group", () => {
    expect(groupOpenFor(TREE, "/employees")).toBeNull();
    expect(groupOpenFor(TREE, "/setting")).toBeNull();
  });

  test("a path outside every menu opens no group", () => {
    expect(groupOpenFor(TREE, "/somewhere-else")).toBeNull();
    expect(groupOpenFor(TREE, "/")).toBeNull();
  });
});

describe("activePath (the highlight follows the pending target)", () => {
  test("follows the current path when nothing is pending", () => {
    expect(activePath("/employees", null)).toBe("/employees");
    expect(isHighlighted("employees", activePath("/employees", null))).toBe(
      true
    );
  });

  test("follows the pending target while one exists", () => {
    const path = activePath("/employees", "/dashboard");
    expect(isHighlighted("dashboard", path)).toBe(true);
    expect(isHighlighted("employees", path)).toBe(false);
  });

  test("falls back to the current path once the pending target clears", () => {
    // commit, failure and an overtaken click all end as "nothing pending"
    const before = activePath("/employees", "/dashboard");
    const after = activePath("/employees", null);
    expect(isHighlighted("dashboard", before)).toBe(true);
    expect(isHighlighted("employees", after)).toBe(true);
    expect(isHighlighted("dashboard", after)).toBe(false);
  });

  test("a pending child opens its group, a pending top-level item closes none", () => {
    expect(groupOpenFor(TREE, activePath("/employees", "/perusahaan"))).toBe(
      "master"
    );
    expect(groupOpenFor(TREE, activePath("/perusahaan", "/employees"))).toBe(
      null
    );
  });

  test("the last click wins: the second target replaces the first", () => {
    const path = activePath("/employees", "/attendance");
    expect(isHighlighted("attendance", path)).toBe(true);
    const moved = activePath("/employees", "/perusahaan");
    expect(isHighlighted("attendance", moved)).toBe(false);
    expect(isHighlighted("perusahaan", moved)).toBe(true);
    expect(groupOpenFor(TREE, moved)).toBe("master");
  });
});

describe("isClickIgnored", () => {
  test("a click on the pending target is ignored", () => {
    expect(isClickIgnored("/dashboard", "/dashboard")).toBe(true);
  });

  test("a click on another target is not", () => {
    expect(isClickIgnored("/dashboard", "/employees")).toBe(false);
  });

  test("nothing is ignored while nothing is pending", () => {
    expect(isClickIgnored(null, "/dashboard")).toBe(false);
  });
});

describe("pendingExpired (the ceiling on a pending target)", () => {
  // A hard navigation that the browser aborted (Esc, Stop) or a page restored
  // from the back-forward cache leaves the link's status pending for good and
  // nothing else says so; the ceiling is the last resort that gives the
  // highlight back.
  test("a navigation younger than the ceiling is still on its way", () => {
    expect(pendingExpired(1_000, 1_000 + PENDING_CEILING_MS - 1)).toBe(false);
  });

  test("a navigation at or past the ceiling is given up", () => {
    expect(pendingExpired(1_000, 1_000 + PENDING_CEILING_MS)).toBe(true);
    expect(pendingExpired(1_000, 1_000 + PENDING_CEILING_MS * 2)).toBe(true);
  });

  test("the ceiling is long enough for a genuinely slow network", () => {
    expect(PENDING_CEILING_MS).toBeGreaterThanOrEqual(15_000);
  });
});
