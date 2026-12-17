/**
 * Peringkat Operator's address, without a browser.
 *
 *   cd apps/web && bun test lib/leaderboard-url-state.test.ts
 */

import { describe, expect, test } from "bun:test";

import {
  breakdownHref,
  leaderboardChoice,
  leaderboardHref,
  leaderboardQuery,
  leaderboardRedirect,
  leaderboardListState as list,
} from "./leaderboard-url-state";

const TODAY = "2026-12-17";
const TYPE = "11111111-2222-4333-8444-555555555555";
const DEPT = "99999999-2222-4333-8444-555555555555";
const OTHER = "88888888-2222-4333-8444-555555555555";
/* As an address writes it: the comma between ids is encoded. */
const IN_BOTH = `department=in.${DEPT}%2C${OTHER}`;
const NOT_DEPT = `department=notin.${DEPT}`;
const NOVEMBER = "from=2026-11-01&to=2026-11-30";

const parse = (query: string) => list.parse(new URLSearchParams(query), TODAY);
const written = (query: string) => list.serialize(parse(query));
const departments = (...values: string[]) =>
  ({ type: "choice", operator: "in", values }) as const;

describe("parse and serialize", () => {
  test("a whole address reads back as it was written", () => {
    const query = `${NOVEMBER}&unitType=${TYPE}&q=ali&${IN_BOTH}&page=3&pageSize=25`;
    expect(written(query)).toBe(query);
    expect(parse(query).filters).toEqual({
      department: departments(DEPT, OTHER),
    });
  });

  test("the period is always written, defaults never", () => {
    expect(written(`${NOVEMBER}&page=1&pageSize=10&q=&unitType=`)).toBe(
      NOVEMBER
    );
    expect(written("")).toBe("from=2026-12-01&to=2026-12-31");
  });

  test("malformed values are ignored", () => {
    expect(
      written(
        `${NOVEMBER}&unitType=dump&department=any.${DEPT}&page=0&pageSize=50`
      )
    ).toBe(NOVEMBER);
  });

  test("an old link's bare department id opens with no filter", () => {
    expect(written(`${NOVEMBER}&department=${DEPT}`)).toBe(NOVEMBER);
  });

  test("the server's search params read the same as the browser's", () => {
    expect(
      list.parse(
        { from: "2026-11-01", to: "2026-11-30", page: ["2", "3"] },
        TODAY
      )
    ).toEqual(parse(`${NOVEMBER}&page=2`));
  });

  test("the list query is the address under the API's names", () => {
    expect(leaderboardQuery(parse(NOVEMBER))).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      page: 1,
      pageSize: 10,
    });
    expect(
      leaderboardQuery(
        parse(`${NOVEMBER}&unitType=${TYPE}&${NOT_DEPT}&q=ali&page=2`)
      )
    ).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      unitType: TYPE,
      department: `notin.${DEPT}`,
      q: "ali",
      page: 2,
      pageSize: 10,
    });
  });
});

describe("the server's redirect", () => {
  const redirect = (query: string) =>
    leaderboardRedirect(new URLSearchParams(query), TODAY);
  const DECEMBER = "/leaderboard?from=2026-12-01&to=2026-12-31";

  test("a bare address goes to this month", () => {
    expect(redirect("")).toBe(DECEMBER);
  });

  test("so does a period that cannot be read, keeping the rest", () => {
    expect(redirect("from=2026-11-01")).toBe(DECEMBER);
    expect(redirect("from=2026-11-30&to=2026-11-01")).toBe(DECEMBER);
    expect(redirect("from=2025-01-01&to=2026-11-01")).toBe(DECEMBER);
    expect(redirect("to=2026-02-30&q=ali&page=2")).toBe(
      `${DECEMBER}&q=ali&page=2`
    );
  });

  test("a readable period is left alone", () => {
    expect(redirect(NOVEMBER)).toBeNull();
  });
});

describe("transitions", () => {
  const at = parse(
    `${NOVEMBER}&unitType=${TYPE}&${NOT_DEPT}&q=ali&page=3&pageSize=25`
  );
  const kept = `q=ali&${NOT_DEPT}`;

  test("a new period drops the unit type and returns to page 1", () => {
    expect(
      list.serialize(
        list.withPeriod(at, { from: "2026-10-01", to: "2026-10-31" })
      )
    ).toBe(`from=2026-10-01&to=2026-10-31&${kept}&pageSize=25`);
  });

  test("the period already shown changes nothing", () => {
    expect(
      list.withPeriod(at, { from: "2026-11-01", to: "2026-11-30" })
    ).toEqual(at);
  });

  test("a new tab keeps the search and returns to page 1", () => {
    expect(list.serialize(list.withUnitType(at, ""))).toBe(
      `${NOVEMBER}&${kept}&pageSize=25`
    );
  });

  test("a new department choice keeps the tab and the search, at page 1", () => {
    expect(
      list.serialize(
        list.withFilter(at, "department", departments(DEPT, OTHER))
      )
    ).toBe(`${NOVEMBER}&unitType=${TYPE}&q=ali&${IN_BOTH}&pageSize=25`);
  });

  test("removing the pills keeps the search, at page 1", () => {
    const without = `${NOVEMBER}&unitType=${TYPE}&q=ali&pageSize=25`;
    expect(list.serialize(list.withoutFilter(at, "department"))).toBe(without);
    expect(list.serialize(list.withoutFilters(at))).toBe(without);
  });

  test("Hapus semua clears the search and the departments only", () => {
    expect(list.serialize(list.clearNarrowing(at))).toBe(
      `${NOVEMBER}&unitType=${TYPE}&pageSize=25`
    );
  });

  test("a new search returns to page 1, keeping the leaderboard", () => {
    expect(list.serialize(list.withSearch(at, " budi "))).toBe(
      `${NOVEMBER}&unitType=${TYPE}&q=budi&${NOT_DEPT}&pageSize=25`
    );
  });

  test("a new page size returns to page 1", () => {
    expect(list.withPageSize(at, 5)).toMatchObject({ page: 1, pageSize: 5 });
  });

  test("a page past the last clamps", () => {
    expect(list.isPastEnd(at, 30)).toBe(true);
    expect(list.clampPage(at, 30).page).toBe(2);
    expect(list.clampPage(at, 0).page).toBe(1);
    expect(list.clampPage(at, 90)).toEqual(at);
  });
});

describe("Rincian Poin", () => {
  const state = parse(
    `${NOVEMBER}&unitType=${TYPE}&${IN_BOTH}&q=ali&page=3&pageSize=5`
  );

  test("carries the whole address out, and back to it", () => {
    const out = breakdownHref("e1", state);
    expect(out).toBe(`/leaderboard/e1?${list.serialize(state)}`);
    const read = list.parse(new URLSearchParams(out.split("?")[1]), TODAY);
    expect(leaderboardHref(read)).toBe(`/leaderboard?${list.serialize(state)}`);
  });

  test("asks for the departments the leaderboard is of, and no page", () => {
    expect(leaderboardChoice(state)).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
      unitType: TYPE,
      department: `in.${DEPT},${OTHER}`,
    });
    expect(leaderboardChoice(parse(NOVEMBER))).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    });
  });
});
