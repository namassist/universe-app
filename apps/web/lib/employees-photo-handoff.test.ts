import { beforeEach, describe, expect, test } from "bun:test";

import {
  clearStagedPhoto,
  isPhotoFailed,
  photoFailedHref,
  stagedPhotoFor,
  stashPhoto,
} from "@/lib/employees-photo-handoff";

const file = new File(["x"], "a.jpg", { type: "image/jpeg" });

describe("staged photo", () => {
  beforeEach(clearStagedPhoto);

  test("is returned only for the employee it was staged for", () => {
    stashPhoto("123", file);
    expect(stagedPhotoFor("123")).toBe(file);
    expect(stagedPhotoFor("456")).toBeNull();
  });

  test("is gone once cleared", () => {
    stashPhoto("123", file);
    clearStagedPhoto();
    expect(stagedPhotoFor("123")).toBeNull();
  });

  test("a newer stash replaces the older one", () => {
    const other = new File(["y"], "b.jpg");
    stashPhoto("123", file);
    stashPhoto("456", other);
    expect(stagedPhotoFor("123")).toBeNull();
    expect(stagedPhotoFor("456")).toBe(other);
  });
});

describe("photoFailedHref", () => {
  test("is the saved employee's edit page with returnTo and the marker", () => {
    const href = photoFailedHref("123", "/employees?q=a&page=2");
    const url = new URL(href, "http://x.invalid");
    expect(url.pathname).toBe("/employees/123/edit");
    expect(url.searchParams.get("returnTo")).toBe("/employees?q=a&page=2");
    expect(url.searchParams.get("photo")).toBe("failed");
  });

  test("encodes the NIK", () => {
    expect(photoFailedHref("a/b", "/employees")).toStartWith(
      "/employees/a%2Fb/edit?"
    );
  });
});

describe("isPhotoFailed", () => {
  test("accepts only the marker", () => {
    expect(isPhotoFailed("failed")).toBe(true);
    expect(isPhotoFailed("ok")).toBe(false);
    expect(isPhotoFailed(undefined)).toBe(false);
    expect(isPhotoFailed(["failed"])).toBe(false);
  });
});
