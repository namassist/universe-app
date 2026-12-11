import { describe, expect, test } from "bun:test";

import { groupOpenFor, isHighlighted, type NavTree } from "./nav-state";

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
