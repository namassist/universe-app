import { describe, expect, test } from "bun:test";

import {
  afterBulkDelete,
  EMPTY_SELECTION,
  headerState,
  removeEntry,
  selectedIds,
  selectedNames,
  toggleEntry,
  togglePage,
} from "./master-selection";

const row = (id: string, writable = true) => ({
  id,
  name: `Name ${id}`,
  writable,
});

describe("master selection", () => {
  test("accumulates across pages, holding the display name", () => {
    let sel = togglePage(EMPTY_SELECTION, [row("a"), row("b")]);
    // The operator turns to another page and ticks one more entry there.
    sel = toggleEntry(sel, "c", "Name c");
    expect(selectedIds(sel)).toEqual(["a", "b", "c"]);
    expect(selectedNames(sel)).toEqual(["Name a", "Name b", "Name c"]);
  });

  test("toggling a ticked entry unticks it", () => {
    const sel = toggleEntry(toggleEntry(EMPTY_SELECTION, "a", "A"), "a", "A");
    expect(selectedIds(sel)).toEqual([]);
  });

  test("the header checkbox covers only the writable entries of the page", () => {
    const page = [row("a"), row("x", false), row("b")];
    const sel = togglePage(EMPTY_SELECTION, page);
    expect(selectedIds(sel)).toEqual(["a", "b"]);
    expect(headerState(sel, page)).toEqual({ all: true, some: true });
  });

  test("the header checkbox leaves other pages' entries alone when it clears", () => {
    const other = toggleEntry(EMPTY_SELECTION, "z", "Name z");
    const page = [row("a"), row("b")];
    const ticked = togglePage(other, page);
    const cleared = togglePage(ticked, page);
    expect(selectedIds(cleared)).toEqual(["z"]);
  });

  test("a partly ticked page ticks the rest, and reads as indeterminate", () => {
    const page = [row("a"), row("b")];
    const partial = toggleEntry(EMPTY_SELECTION, "a", "Name a");
    expect(headerState(partial, page)).toEqual({ all: false, some: true });
    expect(selectedIds(togglePage(partial, page))).toEqual(["a", "b"]);
  });

  test("a page with nothing writable has an unchecked header", () => {
    expect(headerState(EMPTY_SELECTION, [row("x", false)])).toEqual({
      all: false,
      some: false,
    });
  });

  test("a full success clears the selection", () => {
    const sel = togglePage(EMPTY_SELECTION, [row("a"), row("b")]);
    expect(selectedIds(afterBulkDelete(sel, []))).toEqual([]);
  });

  test("after a partial success only the blocked entries stay", () => {
    const sel = togglePage(EMPTY_SELECTION, [row("a"), row("b"), row("c")]);
    const after = afterBulkDelete(sel, [{ id: "b" }, { id: "q" }]);
    expect(selectedIds(after)).toEqual(["b"]);
    expect(selectedNames(after)).toEqual(["Name b"]);
  });

  test("removing one entry keeps the rest", () => {
    const sel = togglePage(EMPTY_SELECTION, [row("a"), row("b")]);
    expect(selectedIds(removeEntry(sel, "a"))).toEqual(["b"]);
    expect(removeEntry(sel, "zzz")).toBe(sel);
  });
});

describe("master selection keyed by another identifier", () => {
  test("a unit register selects by unit code and is labelled by code", () => {
    const unit = (code: string) => ({ id: code, name: code, writable: true });
    let sel = togglePage(EMPTY_SELECTION, [unit("DT-001"), unit("DT-002")]);
    sel = toggleEntry(sel, "EX-010", "EX-010");
    expect(selectedIds(sel)).toEqual(["DT-001", "DT-002", "EX-010"]);
    expect(selectedNames(sel)).toEqual(["DT-001", "DT-002", "EX-010"]);
    expect(afterBulkDelete(sel, [{ id: "DT-002" }])).toEqual(
      new Map([["DT-002", "DT-002"]])
    );
  });
});
