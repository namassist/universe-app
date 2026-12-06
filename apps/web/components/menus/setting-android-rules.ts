/**
 * The pure half of Setting → Versi Android: which release the phones are
 * told about, and whether a picked file is worth uploading.
 *
 * `releaseSummary` mirrors the API's version check (`routes/mobile.ts`) so the
 * tab can say what a phone will see without asking for it a second time.
 */

/** The API's cap (Cloudflare's body limit), repeated to refuse before upload. */
export const MAX_APK_BYTES = 100 * 1024 * 1024;

export type SummaryRelease = {
  versionCode: number;
  versionName: string;
  active: boolean;
  mandatory: boolean;
};

/** The newest active release, and the newest active mandatory one. */
export function releaseSummary<T extends SummaryRelease>(
  rows: readonly T[]
): { latest: T | null; minimum: T | null } {
  const newest = (keep: (r: T) => boolean) =>
    rows
      .filter(keep)
      .reduce<T | null>(
        (best, r) => (!best || r.versionCode > best.versionCode ? r : best),
        null
      );
  return {
    latest: newest((r) => r.active),
    minimum: newest((r) => r.active && r.mandatory),
  };
}

/** Why a picked file cannot be uploaded, or null if it can. */
export function apkProblem(file: {
  name: string;
  size: number;
}): "type" | "size" | null {
  if (!file.name.toLowerCase().endsWith(".apk")) return "type";
  if (file.size > MAX_APK_BYTES) return "size";
  return null;
}

export function fmtBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
