/**
 * Reading an uploaded APK's identity from its binary manifest, so a release
 * is never described by hand (owner, 2026-12-05).
 *
 *   bun test src/modules/mobile/test/apk-manifest.test.ts
 */

import { describe, expect, test } from "bun:test";
import { strToU8, unzipSync, zipSync } from "fflate";

import { buildApk } from "./apk-fixture";
import {
  ApkManifestError,
  MAX_MANIFEST_BYTES,
  readApkManifest,
} from "../apk-manifest";

const base = {
  packageName: "id.co.unggul.universe",
  versionCode: 14,
  versionName: "1.1",
};

describe("readApkManifest", () => {
  test("reads package, versionCode and versionName from a UTF-16 pool", () => {
    expect(readApkManifest(buildApk(base))).toEqual(base);
  });

  test("reads a UTF-8 pool, as aapt2 writes by default", () => {
    expect(readApkManifest(buildApk({ ...base, utf8: true }))).toEqual(base);
  });

  test("names the attributes by resource id when a shrinker blanked them", () => {
    expect(
      readApkManifest(buildApk({ ...base, stripAttributeNames: true }))
    ).toEqual(base);
  });

  test("keeps a non-ASCII version name intact", () => {
    const apk = buildApk({ ...base, versionName: "1.1-βeta", utf8: true });
    expect(readApkManifest(apk).versionName).toBe("1.1-βeta");
  });

  test("refuses a file that is not a zip", () => {
    expect(() => readApkManifest(strToU8("not an apk at all"))).toThrow(
      ApkManifestError
    );
  });

  test("refuses a zip with no AndroidManifest.xml", () => {
    const zip = zipSync({ "readme.txt": strToU8("hello") });
    expect(() => readApkManifest(zip)).toThrow(/AndroidManifest/);
  });

  test("refuses a manifest that is not binary XML", () => {
    const zip = zipSync({
      "AndroidManifest.xml": strToU8('<manifest package="x"/>'),
    });
    expect(() => readApkManifest(zip)).toThrow(ApkManifestError);
  });

  test("refuses a truncated manifest rather than reading past its end", () => {
    const whole = buildApk(base);
    const manifest = zipSync({
      "AndroidManifest.xml": readManifestBytes(whole).slice(0, 60),
    });
    expect(() => readApkManifest(manifest)).toThrow(ApkManifestError);
  });

  test("refuses a version name given as a resource reference", () => {
    const apk = buildApk({ ...base, versionNameAsReference: true });
    expect(() => readApkManifest(apk)).toThrow(/versionName/);
  });

  test("refuses an oversized manifest entry without inflating it", () => {
    const zip = zipSync({
      "AndroidManifest.xml": new Uint8Array(MAX_MANIFEST_BYTES + 1),
    });
    expect(() => readApkManifest(zip)).toThrow(/terlalu besar/);
  });

  test("refuses a version name too long to be one", () => {
    const apk = buildApk({ ...base, versionName: "1.".repeat(40) });
    expect(() => readApkManifest(apk)).toThrow(/versionName/);
  });

  test("refuses a package name that is not one", () => {
    const apk = buildApk({ ...base, packageName: "not a package" });
    expect(() => readApkManifest(apk)).toThrow(/package/);
  });

  test("refuses a version code of zero", () => {
    expect(() =>
      readApkManifest(buildApk({ ...base, versionCode: 0 }))
    ).toThrow(/versionCode/);
  });
});

function readManifestBytes(apk: Uint8Array): Uint8Array {
  return unzipSync(apk)["AndroidManifest.xml"]!;
}
