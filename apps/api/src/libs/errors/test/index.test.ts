import { describe, expect, test } from "bun:test";

import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  UnauthorizedError,
  UnprocessableEntityError,
} from "@errors";

describe("the six error classes", () => {
  test.each([
    [UnauthorizedError, "UnauthorizedError", 401],
    [ForbiddenError, "ForbiddenError", 403],
    [NotFoundError, "NotFoundError", 404],
    [RateLimitError, "RateLimitError", 429],
  ] as const)(
    "%p carries its status, code and message",
    (Class, name, status) => {
      const error = new Class("some_code", "Some words");

      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({
        name,
        status,
        code: "some_code",
        message: "Some words",
      });
    }
  );

  test.each([
    [BadRequestError, "BadRequestError", 400],
    [UnprocessableEntityError, "UnprocessableEntityError", 422],
  ] as const)("%p also names the fields at fault", (Class, name, status) => {
    const errors = [{ field: "name", message: "Role already exists" }];
    const error = new Class("role_exists", "Role already exists", errors);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name,
      status,
      code: "role_exists",
      message: "Role already exists",
      errors: [{ field: "name", message: "Role already exists" }],
    });
  });

  test("a RateLimitError says how long to wait only when it knows", () => {
    expect(
      new RateLimitError("rate_limited", "Coba lagi", 30).retryAfterSeconds
    ).toBe(30);
    expect(
      new RateLimitError("rate_limited", "Coba lagi").retryAfterSeconds
    ).toBeUndefined();
  });
});
