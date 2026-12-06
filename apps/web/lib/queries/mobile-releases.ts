import { queryOptions } from "@tanstack/react-query";

import { api, API_URL, unwrap } from "@/lib/api";

export const mobileReleasesKey = ["mobile-releases"] as const;

export const mobileReleasesQueryOptions = () =>
  queryOptions({
    queryKey: mobileReleasesKey,
    queryFn: () => unwrap(api.v1.mobile.releases.get()),
  });

export type MobileRelease = Awaited<
  ReturnType<
    NonNullable<ReturnType<typeof mobileReleasesQueryOptions>["queryFn"]>
  >
>[number];

/** Where a release's APK downloads from: the same link the phones get. */
export const releaseApkUrl = (id: string) =>
  `${API_URL}/v1/mobile/releases/${id}/apk`;

/**
 * Upload an APK as a new release, reporting progress as it goes.
 *
 * Deliberately not Eden: `fetch` reports no upload progress, and an APK of
 * 50 MB through the tunnel takes long enough that a bare spinner reads as a
 * hang. A failure rejects with the same `{ status, value }` shape an Eden
 * error has, so `errorMessage` reads the API's message from either.
 */
export function uploadRelease(
  input: { file: File; mandatory: boolean; notes: string },
  onProgress: (percent: number) => void
): Promise<MobileRelease> {
  const form = new FormData();
  form.append("file", input.file);
  form.append("mandatory", String(input.mandatory));
  if (input.notes.trim()) form.append("notes", input.notes);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_URL}/v1/mobile/releases`);
    // Carries the httpOnly session cookie, as `credentials: "include"` does.
    xhr.withCredentials = true;
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress((e.loaded / e.total) * 100);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300)
        resolve(xhr.response as MobileRelease);
      else reject({ status: xhr.status, value: xhr.response });
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.send(form);
  });
}
