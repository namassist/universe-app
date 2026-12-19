/**
 * The catalogues' list read, asked of the repository itself (#300): what a row
 * of each shape carries, the page and its total, the sorts and the default
 * order, the search, each filter with its operators, and the refusals.
 * Expected rows are this run's fixtures, named; every query searches for the
 * run's tag so the seed's entries never enter a page.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import type { MasterKind } from "@universe/contracts";
import { BadRequestError } from "@errors";
import { CatalogueRepository } from "@repositories";
import type { DatatableType } from "@types";

import { db, schema } from "../../../db/index";

const run = crypto.randomUUID().slice(0, 8).toUpperCase();
const tag = `ZZ Uji Katalog ${run}`;
const codeOf = (who: string) => `ZK${run}${who}`;
const id = new Map<string, string>();
const idOf = (who: string): string => id.get(who)!;

const request = (over: Partial<DatatableType> = {}): DatatableType => ({
  page: 1,
  perPage: 100,
  search: tag,
  filter: {},
  ...over,
});

const short = (rows: { name: string }[]): string[] =>
  rows.map((row) => row.name.replace(`${tag} `, ""));

/** The run's entries a request lets through, by short name, in page order. */
async function seen(
  kind: MasterKind,
  over: Partial<DatatableType> = {}
): Promise<string[]> {
  return short((await CatalogueRepository().findAll(kind, request(over))).data);
}

const day = (date: string) => new Date(`${date}T00:00:00Z`);

/** Remembers each inserted row's id under its short name. */
function remember(rows: { id: string; name: string }[]): void {
  for (const row of rows) id.set(row.name.replace(`${tag} `, ""), row.id);
}

beforeAll(async () => {
  // who, active, created, last changed
  const messes: [string, boolean, string, string][] = [
    ["alfa", true, "2019-01-01", "2020-01-03"],
    ["bravo", true, "2019-01-02", "2020-01-05"],
    ["charlie", false, "2019-01-03", "2020-01-09"],
    ["delta", true, "2019-01-04", "2020-01-04"],
    ["echo", true, "2019-01-04", "2020-01-04"],
    ["foxtrot", true, "2019-01-05", "2020-01-04"],
  ];
  remember(
    await db
      .insert(schema.mess)
      .values(
        messes.map(([who, active, created, changed]) => ({
          name: `${tag} ${who}`,
          active,
          createdAt: day(created),
          updatedAt: day(changed),
        }))
      )
      .returning({ id: schema.mess.id, name: schema.mess.name })
  );
  remember(
    await db
      .insert(schema.companies)
      .values([
        {
          name: `${tag} PT A`,
          code: codeOf("A"),
          description: "100% tambang",
          createdAt: day("2019-01-01"),
        },
        {
          name: `${tag} PT B`,
          code: codeOf("B"),
          description: "kontraktor",
          createdAt: day("2019-01-02"),
        },
      ])
      .returning({ id: schema.companies.id, name: schema.companies.name })
  );
  remember(
    await db
      .insert(schema.departments)
      .values([
        { name: `${tag} a1`, companyId: idOf("PT A"), description: "produksi" },
        { name: `${tag} a2`, companyId: idOf("PT A"), description: "logistik" },
        { name: `${tag} b1`, companyId: idOf("PT B"), description: "produksi" },
      ])
      .returning({ id: schema.departments.id, name: schema.departments.name })
  );
  remember(
    await db
      .insert(schema.positions)
      .values([
        {
          name: `${tag} p1`,
          departmentId: idOf("a1"),
          description: "operator",
          fleetAllocation: true,
          createdAt: day("2019-01-01"),
        },
        { name: `${tag} p2`, departmentId: idOf("a2"), description: "staf" },
        {
          name: `${tag} p3`,
          departmentId: idOf("b1"),
          description: "operator",
          fleetAllocation: true,
        },
      ])
      .returning({ id: schema.positions.id, name: schema.positions.name })
  );
  remember(
    await db
      .insert(schema.unitTypes)
      .values([
        {
          name: `${tag} t1`,
          kind: "excavator",
          createdAt: day("2019-01-01"),
        },
        { name: `${tag} t2`, kind: "dozer" },
        { name: `${tag} t3`, kind: "excavator" },
      ])
      .returning({ id: schema.unitTypes.id, name: schema.unitTypes.name })
  );
});

afterAll(async () => {
  const ids = [...id.values()];
  if (!ids.length) return;
  for (const table of [
    schema.positions,
    schema.departments,
    schema.companies,
    schema.unitTypes,
    schema.mess,
  ])
    await db.delete(table).where(inArray(table.id, ids));
});

const byName = { sort: "name", sortDirection: "asc" } as const;

describe("CatalogueRepository().findAll: the page", () => {
  test("reads inactive last, then the latest change, the latest creation and the name", async () => {
    expect(await seen("mess")).toEqual([
      "bravo",
      "foxtrot",
      "delta",
      "echo",
      "alfa",
      "charlie",
    ]);
  });

  test("cuts the page from the whole set, and counts the whole set", async () => {
    const page = await CatalogueRepository().findAll(
      "mess",
      request({ page: 2, perPage: 4 })
    );

    expect(short(page.data)).toEqual(["alfa", "charlie"]);
    expect(page.meta).toEqual({ page: 2, limit: 4, totalCount: 6 });
  });

  test("a page past the end is empty, with the true total", async () => {
    const page = await CatalogueRepository().findAll(
      "mess",
      request({ page: 9, perPage: 4 })
    );

    expect(page.data).toEqual([]);
    expect(page.meta).toEqual({ page: 9, limit: 4, totalCount: 6 });
  });
});

describe("CatalogueRepository().findAll: the row", () => {
  const rowOf = async (kind: MasterKind, who: string) =>
    (
      await CatalogueRepository().findAll(
        kind,
        request({ search: `${tag} ${who}` })
      )
    ).data;

  test("a plain catalogue carries the shared fields only", async () => {
    expect(await rowOf("mess", "alfa")).toEqual([
      {
        id: idOf("alfa"),
        name: `${tag} alfa`,
        active: true,
        createdAt: "2019-01-01T00:00:00.000Z",
      },
    ]);
  });

  test("a company carries its code, a unit type its unit kind", async () => {
    expect(await rowOf("perusahaan", "PT A")).toEqual([
      {
        id: idOf("PT A"),
        name: `${tag} PT A`,
        active: true,
        createdAt: "2019-01-01T00:00:00.000Z",
        description: "100% tambang",
        code: codeOf("A"),
      },
    ]);
    expect(await rowOf("jenis-unit", "t1")).toEqual([
      {
        id: idOf("t1"),
        name: `${tag} t1`,
        active: true,
        createdAt: "2019-01-01T00:00:00.000Z",
        unitKind: "excavator",
      },
    ]);
  });

  test("a department carries its company's name", async () => {
    const [row] = await rowOf("departemen", "a2");
    expect(row).toMatchObject({
      id: idOf("a2"),
      description: "logistik",
      companyId: idOf("PT A"),
      companyName: `${tag} PT A`,
    });
  });

  test("a position carries its department's name and its company's code", async () => {
    expect(await rowOf("jabatan", "p1")).toEqual([
      {
        id: idOf("p1"),
        name: `${tag} p1`,
        active: true,
        createdAt: "2019-01-01T00:00:00.000Z",
        description: "operator",
        fleetAllocation: true,
        departmentId: idOf("a1"),
        departmentName: `${tag} a1`,
        companyCode: codeOf("A"),
      },
    ]);
  });
});

describe("CatalogueRepository().findAll: sort", () => {
  test("the default order reverses, the inactive first", async () => {
    expect(await seen("mess", { sortDirection: "asc" })).toEqual([
      "charlie",
      "alfa",
      "delta",
      "echo",
      "foxtrot",
      "bravo",
    ]);
  });

  test("by name, either way", async () => {
    const ascending = ["alfa", "bravo", "charlie", "delta", "echo", "foxtrot"];
    expect(await seen("mess", byName)).toEqual(ascending);
    expect(await seen("mess", { sort: "name", sortDirection: "desc" })).toEqual(
      [...ascending].reverse()
    );
  });

  test("by creation, equal stamps falling back to the name", async () => {
    expect(await seen("mess", { sort: "createdAt" })).toEqual([
      "foxtrot",
      "delta",
      "echo",
      "charlie",
      "bravo",
      "alfa",
    ]);
  });

  test("refuses a sort the list does not have", async () => {
    await expect(seen("mess", { sort: "code" })).rejects.toThrow(
      BadRequestError
    );
  });
});

describe("CatalogueRepository().findAll: search", () => {
  test("reaches the name, ignoring case", async () => {
    expect(
      await seen("mess", { search: `${tag} BRAVO`.toLowerCase() })
    ).toEqual(["bravo"]);
  });

  test("reaches a company's code too", async () => {
    expect(await seen("perusahaan", { search: codeOf("B") })).toEqual(["PT B"]);
  });

  test("does not reach a description", async () => {
    expect(await seen("perusahaan", { search: "100% tambang" })).toEqual([]);
  });

  test("means % and _ literally", async () => {
    expect(await seen("mess", { search: `${tag}%` })).toEqual([]);
    expect(await seen("mess", { search: `${tag}_alfa` })).toEqual([]);
  });
});
