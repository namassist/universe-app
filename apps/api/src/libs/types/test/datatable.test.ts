/**
 * The list query schema as a route validates it: a throwaway list route with
 * the real error handler, answering with what the toolkit made of the query.
 * Touches no store.
 */
import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { datatableQueryParams, type FilterField } from "@types";
import { DatatableToolkit } from "@utils";

import { errorHandler } from "../../../plugins/error-handler";

const FILTER_FIELDS: FilterField[] = [
  { field: "status", type: "choice", enum: ["aktif", "nonaktif"] },
  { field: "name", type: "text" },
];

const app = new Elysia()
  .use(errorHandler)
  .get(
    "/things/",
    ({ query, request }) => DatatableToolkit.parseFilter(query, request.url),
    {
      query: datatableQueryParams({
        sortFields: ["name", "recent"],
        filterFields: FILTER_FIELDS,
        defaultSort: { sort: "recent", direction: "desc" },
      }),
    }
  );

const get = (search: string) =>
  app.handle(new Request(`http://localhost/things/?${search}`));

describe("datatableQueryParams", () => {
  test("defaults the first page of ten, and leaves the sort to the list", async () => {
    const response = await get("");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      page: 1,
      perPage: 10,
      filter: {},
    });
  });

  test("reads every parameter it names, filters included", async () => {
    const response = await get(
      "page=3&perPage=25&search=budi&sort=name&sortDirection=asc&filter[status]=in.aktif"
    );

    expect(await response.json()).toEqual({
      page: 3,
      perPage: 25,
      search: "budi",
      sort: "name",
      sortDirection: "asc",
      filter: { status: "in.aktif" },
    });
  });

  test.each([
    ["a sort the list does not offer", "sort=colour"],
    ["a direction that is neither way", "sortDirection=up"],
    ["a page larger than a list serves", "perPage=500"],
    ["page zero", "page=0"],
  ])("refuses %s with a 422", async (_, search) => {
    expect((await get(search)).status).toBe(422);
  });

  test("a filter's note follows what its type says of it", () => {
    const { filter } = datatableQueryParams({
      sortFields: ["name"],
      filterFields: FILTER_FIELDS,
      defaultSort: { sort: "name", direction: "asc" },
      filterNote: { name: "Only on mess." },
    }).properties;

    expect(filter.properties.name?.description).toBe(
      "A text filter: contains.<value> | notcontains.<value> | eq.<value>. Only on mess."
    );
    expect(filter.properties.status?.description).not.toContain("mess");
  });
});
