import { describe, expect, test } from "bun:test";

import {
  REPORT_KINDS,
  type Filter,
  type ReportKind,
} from "@universe/contracts";

import {
  isNarrowed,
  reportHref,
  reportListState,
  reportQuery,
} from "./report-url-state";

const today: Filter = { type: "date", operator: "today", value: "" };
const deskShift: Filter = { type: "choice", operator: "in", values: ["now"] };

const parse = (kind: ReportKind, query: string) =>
  reportListState(kind).parse(new URLSearchParams(query));

const roundTrip = (kind: ReportKind, query: string) =>
  reportListState(kind).serialize(parse(kind, query));

const narrowed = (state: ReturnType<typeof parse>, scoped?: boolean) =>
  isNarrowed("final-validation", state, scoped);

describe("a report's URL state", () => {
  test("the bare path is today, on the desk shift, page 1 of 10", () => {
    expect(parse("final-validation", "")).toMatchObject({
      filters: { date: today, shift: deskShift },
      page: 1,
      pageSize: 10,
    });
    expect(roundTrip("final-validation", "")).toBe("");
    expect(
      roundTrip(
        "final-validation",
        "date=today&shift=in.now&page=1&pageSize=10"
      )
    ).toBe("");
    expect(
      reportQuery("final-validation", parse("final-validation", ""))
    ).toEqual({ page: 1, pageSize: 10 });
  });

  test("keeps Tanggal, Shift, page and page size", () => {
    const query = "date=on.2026-12-01&shift=in.night&page=3&pageSize=25";
    for (const kind of REPORT_KINDS.filter((k) => k !== "induction-operators"))
      expect(roundTrip(kind, query)).toBe(query);
    expect(roundTrip("operator-no-ftw", "date=yesterday")).toBe(
      "date=yesterday"
    );
  });

  test("Induction Operators never carries a date or a shift", () => {
    const query = "date=on.2026-12-01&shift=in.night&page=2&pageSize=5";
    expect(roundTrip("induction-operators", query)).toBe("page=2&pageSize=5");
    expect(
      reportQuery("induction-operators", parse("induction-operators", query))
    ).toEqual({ page: 2, pageSize: 5 });
  });

  test("keeps Departemen on every report, any of or none of", () => {
    for (const kind of REPORT_KINDS)
      for (const query of ["department=in.d1%2Cd2", "department=notin.d1"])
        expect(roundTrip(kind, query)).toBe(query);
    expect(
      reportQuery(
        "induction-operators",
        parse("induction-operators", "department=notin.d1")
      )
    ).toEqual({ department: "notin.d1", page: 1, pageSize: 10 });
    for (const query of ["department=d1", "department=empty", "department=all"])
      expect(roundTrip("final-validation", query)).toBe("");
  });

  test("a change of Departemen returns to page 1; the x removes it", () => {
    const list = reportListState("final-validation");
    const state = parse("final-validation", "department=in.d1&page=3");
    const two = list.withFilter(state, "department", {
      type: "choice",
      operator: "in",
      values: ["d1", "d2"],
    });
    expect(list.serialize(two)).toBe("department=in.d1%2Cd2");
    expect(list.serialize(list.withoutFilter(state, "department"))).toBe("");
  });

  test("reads anything malformed or unknown as its default", () => {
    for (const query of [
      "date=all&shift=all",
      "date=between.2026-12-01,2026-12-02&shift=in.day,night",
      "date=last.7&shift=notin.day",
      "date=on.2026-02-30&shift=in.evening",
      "date=nonsense&shift=empty&page=0&pageSize=50",
    ]) {
      expect(parse("operator-no-finger", query)).toMatchObject({
        filters: { date: today, shift: deskShift },
        page: 1,
        pageSize: 10,
      });
      expect(roundTrip("operator-no-finger", query)).toBe("");
    }
  });

  test("a change of Tanggal or Shift returns to page 1; the x returns the default", () => {
    const list = reportListState("final-validation");
    const state = parse("final-validation", "date=yesterday&page=3");
    const night = list.withFilter(state, "shift", {
      type: "choice",
      operator: "in",
      values: ["night"],
    });
    expect(night.page).toBe(1);
    expect(list.serialize(night)).toBe("date=yesterday&shift=in.night");
    expect(list.serialize(list.withoutFilter(state, "date"))).toBe("");
  });

  test("a page past the last clamps", () => {
    const list = reportListState("final-validation");
    expect(list.clampPage(parse("final-validation", "page=9"), 12).page).toBe(
      2
    );
    expect(list.clampPage(parse("final-validation", "page=9"), 0).page).toBe(1);
  });

  test("the export asks what the list asks, without the paging", () => {
    expect(
      reportListState("final-validation").toExportQuery(
        parse("final-validation", "date=yesterday&page=2&pageSize=5")
      )
    ).toBe("date=yesterday");
  });
});

describe("a report's Posisi", () => {
  const people = REPORT_KINDS.filter((k) => k !== "equipment-no-operator");

  test("is kept on the reports about people, ids as written", () => {
    for (const kind of people) {
      expect(roundTrip(kind, "position=in.p1,p2")).toBe("position=in.p1%2Cp2");
      expect(reportQuery(kind, parse(kind, "position=notin.p1"))).toMatchObject(
        { position: "notin.p1" }
      );
    }
    expect(roundTrip("equipment-no-operator", "position=in.p1")).toBe("");
  });

  test("returns to page 1, and reads a form it does not take as none", () => {
    const list = reportListState("final-validation");
    const chosen = list.withFilter(
      parse("final-validation", "page=3"),
      "position",
      { type: "choice", operator: "in", values: ["p1"] }
    );
    expect(chosen.page).toBe(1);
    expect(list.serialize(list.withoutFilters(chosen))).toBe("");
    for (const query of ["position=all", "position=empty", "position=eq.p1"])
      expect(roundTrip("final-validation", query)).toBe("");
  });

  test("goes with a tab to the reports about people, not to the units", () => {
    const from = parse("operator-no-finger", "position=in.p1&page=2");
    for (const kind of people)
      expect(reportHref(kind, from, "operator-no-finger")).toBe(
        `/report/${kind}?position=in.p1`
      );
    expect(
      reportHref("equipment-no-operator", from, "operator-no-finger")
    ).toBe("/report/equipment-no-operator");
  });
});

/* #217 */
describe("a report's search", () => {
  test("is kept in the URL, asked of the list and the export", () => {
    const state = parse("final-validation", "q=ali&page=2");
    expect(reportListState("final-validation").serialize(state)).toBe(
      "q=ali&page=2"
    );
    expect(reportQuery("final-validation", state)).toEqual({
      q: "ali",
      page: 2,
      pageSize: 10,
    });
    expect(reportListState("final-validation").toExportQuery(state)).toBe(
      "q=ali"
    );
  });

  test("returns to page 1", () => {
    const list = reportListState("final-validation");
    const state = list.withSearch(parse("final-validation", "page=3"), " ali ");
    expect(list.serialize(state)).toBe("q=ali");
  });

  const people = REPORT_KINDS.filter((k) => k !== "equipment-no-operator");

  test("is carried by a tab between the reports about people", () => {
    for (const from of people)
      for (const to of people)
        expect(reportHref(to, parse(from, "q=ali&page=3"), from)).toBe(
          `/report/${to}?q=ali`
        );
  });

  test("is dropped moving to or from Equipment No Operator", () => {
    for (const kind of people) {
      expect(
        reportHref("equipment-no-operator", parse(kind, "q=ali"), kind)
      ).toBe("/report/equipment-no-operator");
      expect(
        reportHref(
          kind,
          parse("equipment-no-operator", "q=DT-01"),
          "equipment-no-operator"
        )
      ).toBe(`/report/${kind}`);
    }
  });

  test("stays on Equipment No Operator's own tab", () => {
    expect(
      reportHref(
        "equipment-no-operator",
        parse("equipment-no-operator", "q=DT-01"),
        "equipment-no-operator"
      )
    ).toBe("/report/equipment-no-operator?q=DT-01");
  });

  test("narrows the sheet; Tanggal and Shift only say which sheet it is", () => {
    for (const query of [
      "",
      "date=yesterday&shift=in.night&page=2&pageSize=5",
      "q=%20%20",
    ])
      expect(narrowed(parse("final-validation", query))).toBe(false);
    expect(narrowed(parse("final-validation", "q=ali"))).toBe(true);

    /* Departemen narrows the sheet, but not for a scoped caller: their own
       department is applied whether or not the address names it. */
    const named = parse("final-validation", "department=in.d1");
    expect(narrowed(named)).toBe(true);
    expect(narrowed(named, true)).toBe(false);
    expect(
      narrowed(parse("final-validation", "q=ali&department=in.d1"), true)
    ).toBe(true);
  });
});

describe("a report's tabs", () => {
  const from = parse(
    "operator-no-finger",
    "date=on.2026-12-01&shift=in.night&page=3&pageSize=25"
  );

  test("carry Tanggal and Shift, keep the page size and open on page 1", () => {
    expect(reportHref("final-validation", from, "operator-no-finger")).toBe(
      "/report/final-validation?date=on.2026-12-01&shift=in.night&pageSize=25"
    );
    expect(
      reportHref("equipment-no-operator", from, "operator-no-finger")
    ).toBe(
      "/report/equipment-no-operator?date=on.2026-12-01&shift=in.night&pageSize=25"
    );
  });

  test("drop Tanggal and Shift to Induction Operators", () => {
    expect(reportHref("induction-operators", from, "operator-no-finger")).toBe(
      "/report/induction-operators?pageSize=25"
    );
  });

  test("carry Departemen to every report", () => {
    for (const kind of REPORT_KINDS)
      expect(
        reportHref(
          kind,
          parse("final-validation", "department=notin.d1"),
          "final-validation"
        )
      ).toBe(`/report/${kind}?department=notin.d1`);
    expect(
      reportHref(
        "final-validation",
        parse("induction-operators", "department=in.d1"),
        "induction-operators"
      )
    ).toBe("/report/final-validation?department=in.d1");
  });

  test("of a default view are the bare paths", () => {
    const bare = parse("final-validation", "");
    for (const kind of REPORT_KINDS)
      expect(reportHref(kind, bare, "final-validation")).toBe(
        `/report/${kind}`
      );
  });
});
