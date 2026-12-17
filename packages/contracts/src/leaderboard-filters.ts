import type { FilterSpec } from "./filters";

/**
 * Peringkat Operator's filter fields (ADR-0013), by query parameter.
 * Departemen, any of or none of several ids, defines the leaderboard:
 * operators are ranked among the chosen departments. Whose departments a
 * caller may ask for is the API's scope rule.
 */
export const LEADERBOARD_FILTER_SPEC = {
  department: { type: "choice" },
} as const satisfies FilterSpec;
