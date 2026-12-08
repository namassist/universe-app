import { queryOptions } from "@tanstack/react-query";

import { api, API_URL, unwrap, type ApiClient } from "@/lib/api";

export const photoSubmissionsKey = ["photo-submissions"] as const;

/**
 * The photos employees sent that wait for an admin. Polled gently: the badge
 * on the Employees page should notice a new one without a reload, and an admin
 * who has the page open for a shift does not need it faster than a minute.
 */
export const photoSubmissionsQueryOptions = (
  enabled = true,
  client: ApiClient = api
) =>
  queryOptions({
    queryKey: photoSubmissionsKey,
    queryFn: () =>
      unwrap(client.v1.employees["photo-submissions"].get({ query: {} })),
    refetchInterval: 60_000,
    enabled,
  });

export type PhotoSubmissionItem = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof photoSubmissionsQueryOptions>["queryFn"]>
  >
>["items"][number];

/**
 * The submitted photo as an `<img>` source. `submittedAt` is only there to
 * bust the browser's cache when the employee sends another: the server
 * ignores it.
 */
export function submissionPhotoUrl(row: {
  nik: string;
  submittedAt: string;
}): string {
  return `${API_URL}/v1/employees/${encodeURIComponent(row.nik)}/photo/submission?v=${encodeURIComponent(row.submittedAt)}`;
}

export const approvePhoto = (nik: string) =>
  unwrap(api.v1.employees({ nik }).photo.submission.approve.post());

export const rejectPhoto = (nik: string, reason: string) =>
  unwrap(api.v1.employees({ nik }).photo.submission.reject.post({ reason }));

/**
 * The photo on file now, to hold beside the new one. Same cache-busting as
 * above: the official photo of this person changes exactly when a submission of
 * theirs is approved, and that is a different `submittedAt`.
 */
export function currentPhotoUrl(row: {
  nik: string;
  submittedAt: string;
}): string {
  return `${API_URL}/v1/employees/${encodeURIComponent(row.nik)}/photo?v=${encodeURIComponent(row.submittedAt)}`;
}
