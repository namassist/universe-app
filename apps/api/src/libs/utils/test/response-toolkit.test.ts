/**
 * The success bodies, exactly as the toolkit builds them. Through HTTP a
 * stray field would not show: Elysia strips from a success answer whatever
 * its schema does not name, so the body is pinned here, before any route.
 */
import { describe, expect, test } from "bun:test";
import type { PaginationResponse } from "@types";
import { ResponseToolkit } from "@utils";

const ROLE = { id: "a1b2c3d4", name: "Pengawas Lapangan" };

describe("ResponseToolkit.success", () => {
  test("wraps the data in a 200 envelope", () => {
    expect(ResponseToolkit.success(ROLE, "Role retrieved")).toEqual({
      status: 200,
      success: true,
      message: "Role retrieved",
      data: ROLE,
    });
  });

  test('says "Success" when given no message', () => {
    expect(ResponseToolkit.success(ROLE)).toEqual({
      status: 200,
      success: true,
      message: "Success",
      data: ROLE,
    });
  });

  test("keeps the data key when there is nothing to return", () => {
    expect(ResponseToolkit.success(null)).toEqual({
      status: 200,
      success: true,
      message: "Success",
      data: null,
    });
  });

  test.each([201, 202] as const)("carries a %p in the body", (status) => {
    expect(ResponseToolkit.success(null, "Done", status)).toEqual({
      status,
      success: true,
      message: "Done",
      data: null,
    });
  });

  test("hands a repository's page through as it is", () => {
    const page: PaginationResponse<typeof ROLE> = {
      data: [ROLE],
      meta: { page: 2, limit: 10, totalCount: 11 },
    };

    expect(ResponseToolkit.success(page, "Roles retrieved")).toEqual({
      status: 200,
      success: true,
      message: "Roles retrieved",
      data: { data: [ROLE], meta: { page: 2, limit: 10, totalCount: 11 } },
    });
  });
});

describe("ResponseToolkit.created", () => {
  test("is a 201", () => {
    expect(ResponseToolkit.created(ROLE, "Role created")).toEqual({
      status: 201,
      success: true,
      message: "Role created",
      data: ROLE,
    });
  });

  test('says "Success" when given no message', () => {
    expect(ResponseToolkit.created(null)).toEqual({
      status: 201,
      success: true,
      message: "Success",
      data: null,
    });
  });
});

describe("ResponseToolkit.paginated", () => {
  test("builds the page a repository would", () => {
    const meta = { page: 1, limit: 10, totalCount: 1 };

    expect(ResponseToolkit.paginated([ROLE], meta, "Roles retrieved")).toEqual(
      ResponseToolkit.success({ data: [ROLE], meta }, "Roles retrieved")
    );
    expect(ResponseToolkit.paginated([], meta)).toEqual({
      status: 200,
      success: true,
      message: "Success",
      data: { data: [], meta: { page: 1, limit: 10, totalCount: 1 } },
    });
  });

  test("keeps meta to page, limit and totalCount", () => {
    const meta = { page: 1, limit: 10, totalCount: 0, totalPages: 0 };

    const body = ResponseToolkit.paginated([], meta);

    expect(Object.keys(body.data.meta).sort()).toEqual([
      "limit",
      "page",
      "totalCount",
    ]);
  });
});

describe("ResponseToolkit", () => {
  test("offers no way to answer a refusal", () => {
    const methods = Object.getOwnPropertyNames(ResponseToolkit).filter(
      (name) =>
        typeof (ResponseToolkit as unknown as Record<string, unknown>)[name] ===
        "function"
    );

    expect(methods.sort()).toEqual(["created", "paginated", "success"]);
  });
});
