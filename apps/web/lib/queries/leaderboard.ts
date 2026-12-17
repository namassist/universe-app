import { queryOptions } from "@tanstack/react-query";

import { api, unwrap, type ApiClient } from "@/lib/api";

/** The departments this caller may narrow the board to — scoped by the API. */
export const leaderboardDepartmentsQueryOptions = (client: ApiClient = api) =>
  queryOptions({
    queryKey: ["leaderboard", "departments"] as const,
    queryFn: () => unwrap(client.v1.leaderboard.departments.get()),
  });

/** What chooses a leaderboard, under the API's own names; absent for every
    type and the whole site. */
export type LeaderboardChoice = {
  /** "YYYY-MM-DD", both ends counted. */
  from: string;
  to: string;
  unitType?: string;
  department?: string;
};

/** One page of the leaderboard (ADR-0012), built from the parsed URL state by
    `leaderboardQuery`. */
export type LeaderboardQuery = LeaderboardChoice & {
  q?: string;
  page: number;
  pageSize: number;
};

/** The route passes the server's client, so the prefetch and the screen share
    one key and one `queryFn`. */
export const leaderboardQueryOptions = (
  query: LeaderboardQuery,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: ["leaderboard", "list", query] as const,
    queryFn: ({ signal }) =>
      unwrap(client.v1.leaderboard.get({ query, fetch: { signal } })),
  });

/** One operator's period, shift by shift — the page a board's points open. */
export const leaderboardOperatorQueryOptions = (
  employeeId: string,
  choice: LeaderboardChoice
) => {
  const query = {
    from: choice.from,
    to: choice.to,
    ...(choice.unitType ? { unitType: choice.unitType } : {}),
    ...(choice.department ? { department: choice.department } : {}),
  };
  return queryOptions({
    queryKey: ["leaderboard", "operator", employeeId, query] as const,
    queryFn: () =>
      unwrap(api.v1.leaderboard.operators({ employeeId }).get({ query })),
  });
};

export type OperatorBreakdown = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof leaderboardOperatorQueryOptions>["queryFn"]>
  >
>;
export type BreakdownLine = OperatorBreakdown["lines"][number];

export type LeaderboardBoard = Awaited<
  ReturnType<NonNullable<ReturnType<typeof leaderboardQueryOptions>["queryFn"]>>
>;
export type LeaderboardRow = LeaderboardBoard["rows"][number];
