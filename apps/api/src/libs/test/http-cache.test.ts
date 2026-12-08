import { describe, expect, test } from "bun:test";

import { acceptsGzip, stillFresh } from "../http-cache";

describe("stillFresh", () => {
  test("nothing sent is never fresh", () => {
    expect(stillFresh(undefined, '"abc"')).toBe(false);
  });

  test("the same tag, strong or weak on either side, is fresh", () => {
    expect(stillFresh('"abc"', '"abc"')).toBe(true);
    expect(stillFresh('W/"abc"', '"abc"')).toBe(true);
    expect(stillFresh('"abc"', 'W/"abc"')).toBe(true);
    expect(stillFresh('W/"abc"', 'W/"abc"')).toBe(true);
  });

  test("one of a list, or *, is fresh", () => {
    expect(stillFresh('"x", W/"abc"', '"abc"')).toBe(true);
    expect(stillFresh("*", 'W/"abc"')).toBe(true);
  });

  test("another tag is not", () => {
    expect(stillFresh('"abd"', '"abc"')).toBe(false);
  });
});

describe("acceptsGzip", () => {
  test("named, alone or in a list, with or without a weight", () => {
    expect(acceptsGzip("gzip")).toBe(true);
    expect(acceptsGzip("deflate, gzip")).toBe(true);
    expect(acceptsGzip("br;q=1.0, gzip;q=0.8")).toBe(true);
    expect(acceptsGzip("GZIP")).toBe(true);
  });

  test("a wildcard accepts it", () => {
    expect(acceptsGzip("*")).toBe(true);
  });

  test("nothing sent, another coding, or a zero weight refuse it", () => {
    expect(acceptsGzip(undefined)).toBe(false);
    expect(acceptsGzip("identity")).toBe(false);
    expect(acceptsGzip("br, deflate")).toBe(false);
    expect(acceptsGzip("gzip;q=0")).toBe(false);
    expect(acceptsGzip("*;q=0")).toBe(false);
  });

  test("gzip refused by name stays refused under a wildcard", () => {
    expect(acceptsGzip("gzip;q=0, *")).toBe(false);
  });
});
