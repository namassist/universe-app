import { describe, expect, test } from "bun:test";

import {
  nextWallIdQueryOptions,
  wallsKey,
  wallsListKey,
  wallsQueryOptions,
} from "@/lib/queries/devices";
import { wallListStateOf, wallsQuery } from "@/lib/walls-url-state";

/*
 * The route prefetches under the key the screen reads (ADR-0012): both build
 * it from the URL through `wallListState` and `wallsQuery`, so a view spelled
 * two ways is one key, and a different view is another.
 */
const keyOf = (kind: "att" | "fleet", query: string) =>
  wallsQueryOptions(
    wallsQuery(kind, wallListStateOf(kind).parse(new URLSearchParams(query)))
  ).queryKey;

describe("the wall lists' query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    const fromServer = wallsQueryOptions(
      wallsQuery(
        "fleet",
        wallListStateOf("fleet").parse({ status: "in.inactive", page: "2" })
      )
    ).queryKey;
    expect(fromServer).toEqual(keyOf("fleet", "status=in.inactive&page=2"));
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("att", "page=1&pageSize=10")).toEqual(keyOf("att", ""));
    expect(keyOf("att", "page=0&status=bogus")).toEqual(keyOf("att", ""));
  });

  test("a fleet-only filter is not part of Display Attendance's key", () => {
    expect(keyOf("att", "layout=in.monitor-2")).toEqual(keyOf("att", ""));
    expect(keyOf("fleet", "layout=in.monitor-2")).not.toEqual(
      keyOf("fleet", "")
    );
    expect(keyOf("att", "connection=in.online")).not.toEqual(keyOf("att", ""));
  });

  test("another view, or the other screen, is another key", () => {
    expect(keyOf("att", "q=a")).not.toEqual(keyOf("att", ""));
    expect(keyOf("att", "page=2")).not.toEqual(keyOf("att", ""));
    expect(keyOf("fleet", "")).not.toEqual(keyOf("att", ""));
  });

  test("every list sits under the root a wall write invalidates", () => {
    const query = wallsQuery("fleet", wallListStateOf("fleet").defaults);
    expect(wallsListKey(query).slice(0, 2)).toEqual([...wallsKey("fleet")]);
    expect(wallsKey("att")).not.toEqual(wallsKey("fleet"));
  });

  test("the next-ID suggestion has a key per kind", () => {
    expect(nextWallIdQueryOptions("fleet").queryKey).toEqual(
      nextWallIdQueryOptions("fleet").queryKey
    );
    expect(nextWallIdQueryOptions("fleet").queryKey).not.toEqual(
      nextWallIdQueryOptions("att").queryKey
    );
  });
});
