import { describe, expect, test } from "bun:test";

import {
  apkProblem,
  fmtBytes,
  MAX_APK_BYTES,
  releaseSummary,
  type SummaryRelease,
} from "./setting-android-rules";

const r = (
  versionCode: number,
  over: Partial<SummaryRelease> = {}
): SummaryRelease => ({
  versionCode,
  versionName: `1.${versionCode}`,
  active: true,
  mandatory: false,
  ...over,
});

describe("releaseSummary", () => {
  test("nothing released: no latest, no minimum", () => {
    expect(releaseSummary([])).toEqual({ latest: null, minimum: null });
  });

  test("the newest active release is the latest", () => {
    const rows = [r(3, { active: false }), r(2), r(1)];
    expect(releaseSummary(rows).latest?.versionCode).toBe(2);
  });

  test("the newest active mandatory release is the minimum", () => {
    const rows = [
      r(4),
      r(3, { mandatory: true, active: false }),
      r(2, { mandatory: true }),
      r(1, { mandatory: true }),
    ];
    expect(releaseSummary(rows).minimum?.versionCode).toBe(2);
  });

  test("does not depend on the order it is given", () => {
    const rows = [r(1, { mandatory: true }), r(5), r(3, { mandatory: true })];
    expect(releaseSummary(rows)).toMatchObject({
      latest: { versionCode: 5 },
      minimum: { versionCode: 3 },
    });
  });
});

describe("apkProblem", () => {
  const file = (name: string, size: number) => ({ name, size });

  test("an .apk under the limit is fine, whatever its case", () => {
    expect(apkProblem(file("universe-1.1.APK", 40 * 1024 * 1024))).toBeNull();
  });

  test("another kind of file is refused", () => {
    expect(apkProblem(file("universe.aab", 1000))).toBe("type");
  });

  test("a file over the limit is refused", () => {
    expect(apkProblem(file("big.apk", MAX_APK_BYTES + 1))).toBe("size");
  });
});

describe("fmtBytes", () => {
  test("megabytes with one decimal, kilobytes whole, bytes below that", () => {
    expect(fmtBytes(42_100_000)).toBe("40.1 MB");
    expect(fmtBytes(2048)).toBe("2 KB");
    expect(fmtBytes(491)).toBe("491 B");
  });
});
