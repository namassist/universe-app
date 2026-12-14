import { describe, expect, test } from "bun:test";

import { ticketsQueryOptions } from "@/lib/queries/tickets";
import { ticketListState, ticketQuery } from "@/lib/ticket-url-state";

/* The route prefetches under the key the screen reads (ADR-0012). */
const keyOf = (query: string | Record<string, string>) =>
  ticketsQueryOptions(
    ticketQuery(
      ticketListState.parse(
        typeof query === "string" ? new URLSearchParams(query) : query
      )
    )
  ).queryKey;

describe("Tiket's query keys", () => {
  test("the server's and the browser's reading of a URL meet at one key", () => {
    expect(keyOf({ date: "last.7", status: "in.failed", page: "2" })).toEqual(
      keyOf("date=last.7&status=in.failed&page=2")
    );
  });

  test("a default spelled out is the bare list's key", () => {
    expect(keyOf("date=today&page=1&pageSize=10")).toEqual(keyOf(""));
    expect(keyOf("date=bogus&page=0&sort=nope")).toEqual(keyOf(""));
  });

  test("another view is another key; Tanggal stays relative in it", () => {
    expect(keyOf("status=in.failed")).not.toEqual(keyOf(""));
    expect(keyOf("q=a")).not.toEqual(keyOf(""));
    expect(keyOf("sort=at.asc")).not.toEqual(keyOf(""));
    expect([...keyOf("date=yesterday")]).toEqual([
      "tickets",
      "list",
      { date: "yesterday", page: 1, pageSize: 10 },
    ]);
  });
});

describe("Tiket's first-paint choices", () => {
  test("the prefetch reads the lists the screen reads", async () => {
    const { TICKET_CATALOGUES } = await import("@/lib/ticket-prefetch");
    const { masterOptionsKey } = await import("@/lib/queries/master");
    expect(TICKET_CATALOGUES.map(masterOptionsKey)).toEqual([
      ["master", "departemen", "options"],
    ]);
  });
});
