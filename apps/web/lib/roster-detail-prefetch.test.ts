import { describe, expect, test } from "bun:test";

import { rosterDaysQueryOptions } from "@/lib/queries/roster";
import { rosterDetailKeys } from "@/lib/roster-detail-prefetch";
import {
  forDocument,
  parseRosterDetail,
  rosterDetailQuery,
} from "@/lib/roster-detail-url-state";

/* The route prefetches under the key the screen reads (ADR-0012). */
const ID = "b89b29ca-0501-4ab5-8b21-c15fa54f8164";
const screenKey = (query: string) =>
  rosterDaysQueryOptions(
    ID,
    rosterDetailQuery(parseRosterDetail(new URLSearchParams(query)).state)
  ).queryKey;
const routeKey = (query: Record<string, string>) =>
  rosterDetailKeys(ID, parseRosterDetail(query).state).days;

describe("Roster Detail's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(
      routeKey({ p: ID, date: "between.2026-12-01,2026-12-07", page: "2" })
    ).toEqual(screenKey(`p=${ID}&date=between.2026-12-01,2026-12-07&page=2`));
  });

  test("a default spelled out is the bare grid's key", () => {
    expect(screenKey(`p=${ID}&page=1&pageSize=10`)).toEqual(
      screenKey(`p=${ID}`)
    );
    expect(screenKey(`p=${ID}&date=bogus&pageSize=50`)).toEqual(
      screenKey(`p=${ID}`)
    );
  });

  test("another view is another key, and the document's is its own", () => {
    expect(screenKey(`p=${ID}&q=a`)).not.toEqual(screenKey(`p=${ID}`));
    expect(screenKey(`p=${ID}&date=on.2026-12-15`)).not.toEqual(
      screenKey(`p=${ID}`)
    );
    expect([
      ...rosterDetailKeys(ID, parseRosterDetail({ p: ID }).state).document,
    ]).toEqual(["roster-document", ID]);
  });
});

describe("Roster Detail's filter parameters in the key", () => {
  test("Jabatan, Kode roster and Dikoreksi make another key", () => {
    for (const extra of ["position=in.a", "code=in.N", "corrected=in.yes"])
      expect(screenKey(`p=${ID}&${extra}`)).not.toEqual(screenKey(`p=${ID}`));
  });

  test("the route and the screen still meet at one key", () => {
    expect(routeKey({ p: ID, code: "notin.N", corrected: "in.no" })).toEqual(
      screenKey(`p=${ID}&code=notin.N&corrected=in.no`)
    );
  });
});

describe("Dikoreksi on an archived document", () => {
  test("is not carried in the query: the key is the bare grid's", () => {
    const state = parseRosterDetail({ p: ID, corrected: "in.yes" }).state;
    const bare = parseRosterDetail({ p: ID }).state;
    expect(rosterDetailKeys(ID, state, false).days).toEqual(
      rosterDetailKeys(ID, bare, false).days
    );
    expect(rosterDetailKeys(ID, state, true).days).not.toEqual(
      rosterDetailKeys(ID, bare, true).days
    );
    expect(forDocument(state, false).filters.corrected).toBeUndefined();
    expect(forDocument(state, true)).toBe(state);
  });
});
