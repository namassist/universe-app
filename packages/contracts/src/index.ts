/**
 * Shared, runtime-light contracts between api / web / mobile.
 *
 * Rule: nothing server-only in here. No db client, no secrets, no node builtins.
 * This package is imported by the browser bundle.
 */

export const API_VERSION = "v1" as const;

export * from "./access";
export * from "./account-filters";
export * from "./account-import";
export * from "./attendance-filters";
export * from "./catalogue-filters";
export * from "./device-filters";
export * from "./employee-filters";
export * from "./filters";
export * from "./fleet";
export * from "./fleet-filters";
export * from "./ftw-filters";
export * from "./fleet-import";
export * from "./integration";
export * from "./integration-filters";
export * from "./leaderboard-filters";
export * from "./master";
export * from "./master-import";
export * from "./notifications";
export * from "./report";
export * from "./report-filters";
export * from "./ops";
export * from "./pagination";
export * from "./photo";
export * from "./points";
export * from "./role-filters";
export * from "./roster";
export * from "./roster-correction-filters";
export * from "./roster-filters";
export * from "./roster-detail-filters";
export * from "./session";
export * from "./sort";
export * from "./ticket-filters";
export * from "./unit-filters";
export * from "./unit-status-filters";
export * from "./uuid";

/** Shape every non-2xx response from the API uses. */
export type ApiError = {
  code: string;
  message: string;
};
