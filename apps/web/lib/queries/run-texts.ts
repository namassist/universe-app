import { queryOptions } from "@tanstack/react-query";

import { api, unwrap } from "@/lib/api";

export const runTextsKey = ["run-texts"] as const;

export const runTextsQueryOptions = () =>
  queryOptions({
    queryKey: runTextsKey,
    queryFn: () => unwrap(api.v1["run-texts"].get({ query: {} })),
  });

export type RunTextRow = Awaited<
  ReturnType<NonNullable<ReturnType<typeof runTextsQueryOptions>["queryFn"]>>
>[number];
