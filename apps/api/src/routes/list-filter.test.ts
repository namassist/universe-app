/**
 * The query schema builders the server-filtered list endpoints share
 * (`docs/table-filter-api.md` §1.1), driven through a throwaway Elysia app so
 * the parsing pinned here is Elysia's own: repeated keys, comma-separated
 * values, blanks, bounds. No database.
 */

import { describe, expect, test } from "bun:test";
import { Elysia, t } from "elysia";

import {
  anyOf,
  emptiness,
  MAX_FILTER_VALUES,
  MAX_SEARCH_LENGTH,
  search,
} from "./list-filter";

const echo = new Elysia().get("/", ({ query }) => query, {
  query: t.Object({
    ...anyOf("departmentId", t.String({ format: "uuid" })),
    ...anyOf("shift", t.Union([t.Literal("day"), t.Literal("night")])),
    ...emptiness("position"),
    ...search(),
  }),
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

async function get(qs: string) {
  const res = await echo.handle(new Request(`http://local/?${qs}`));
  const body =
    res.status === 200
      ? ((await res.json()) as Record<string, unknown>)
      : undefined;
  return { status: res.status, body };
}

describe("anyOf", () => {
  test("declares the field and its Not twin", () => {
    const shape = anyOf("unitTypeId", t.String());
    expect(Object.keys(shape).sort()).toEqual(["unitTypeId", "unitTypeIdNot"]);
  });

  test("absent stays absent: no default is injected", async () => {
    const { status, body } = await get("");
    expect(status).toBe(200);
    expect(body?.departmentId).toBeUndefined();
    expect(body?.shift).toBeUndefined();
    expect(body?.shiftNot).toBeUndefined();
  });

  test("one value parses as a one-item array", async () => {
    const { body } = await get(`departmentId=${A}`);
    expect(body?.departmentId).toEqual([A]);
  });

  test("repeated keys parse as an array", async () => {
    const { body } = await get(`departmentId=${A}&departmentId=${B}`);
    expect(body?.departmentId).toEqual([A, B]);
  });

  test("a comma-separated value parses as an array", async () => {
    const { body } = await get(`departmentIdNot=${A},${B}`);
    expect(body?.departmentIdNot).toEqual([A, B]);
  });

  test("an enum array accepts its literals", async () => {
    const { status, body } = await get("shift=day&shiftNot=night");
    expect(status).toBe(200);
    expect(body?.shift).toEqual(["day"]);
    expect(body?.shiftNot).toEqual(["night"]);
  });

  test("a blank value is accepted, for the where builder to drop", async () => {
    expect((await get("departmentId=")).status).toBe(200);
    expect((await get("shift=")).status).toBe(200);
  });

  test("a value that is not a uuid is a 422", async () => {
    expect((await get("departmentId=Mining")).status).toBe(422);
  });

  test("a literal outside the enum is a 422", async () => {
    expect((await get("shift=evening")).status).toBe(422);
  });

  test(`more than ${MAX_FILTER_VALUES} values is a 422`, async () => {
    const many = Array.from({ length: MAX_FILTER_VALUES + 1 }, () => A);
    expect((await get(`departmentId=${many.join(",")}`)).status).toBe(422);
    const enough = many.slice(1);
    expect((await get(`departmentId=${enough.join(",")}`)).status).toBe(200);
  });
});

describe("emptiness", () => {
  test("declares {field}Empty", () => {
    expect(Object.keys(emptiness("email"))).toEqual(["emailEmpty"]);
  });

  test("true and false parse as booleans", async () => {
    expect((await get("positionEmpty=true")).body?.positionEmpty).toBe(true);
    expect((await get("positionEmpty=false")).body?.positionEmpty).toBe(false);
  });

  test("absent stays absent", async () => {
    const { status, body } = await get("");
    expect(status).toBe(200);
    expect(body?.positionEmpty).toBeUndefined();
  });

  test("a blank value is accepted, for the where builder to drop", async () => {
    expect((await get("positionEmpty=")).status).toBe(200);
  });

  test("anything else is a 422", async () => {
    expect((await get("positionEmpty=maybe")).status).toBe(422);
  });
});

describe("search", () => {
  test("q and qNot pass through", async () => {
    const { body } = await get("q=dt&qNot=rusak");
    expect(body?.q).toBe("dt");
    expect(body?.qNot).toBe("rusak");
  });

  test("a blank search is accepted, for the where builder to drop", async () => {
    expect((await get("q=&qNot=")).status).toBe(200);
  });

  test(`longer than ${MAX_SEARCH_LENGTH} characters is a 422`, async () => {
    const long = "x".repeat(MAX_SEARCH_LENGTH + 1);
    expect((await get(`q=${long}`)).status).toBe(422);
    expect((await get(`qNot=${long}`)).status).toBe(422);
    expect((await get(`q=${long.slice(1)}`)).status).toBe(200);
  });
});
