import { describe, expect, test } from "bun:test";

import {
  apiFieldErrors,
  firstInvalidField,
  statusBody,
  validateStatusChange,
} from "@/lib/unit-status-form-rules";

describe("what Simpan status marks before any request", () => {
  test("a blank reason, on Alasan", () => {
    expect(
      validateStatusChange({ status: "breakdown", reason: "  " }, "ready")
    ).toEqual({ reason: "required" });
  });

  test("the status the unit already has, on Status", () => {
    expect(
      validateStatusChange(
        { status: "breakdown", reason: "ban pecah" },
        "breakdown"
      )
    ).toEqual({ status: "unchanged" });
  });

  test("both at once", () => {
    expect(
      validateStatusChange({ status: "ready", reason: "" }, "ready")
    ).toEqual({ status: "unchanged", reason: "required" });
  });

  test("nothing for a real change with a reason", () => {
    expect(
      validateStatusChange({ status: "standby", reason: "tunggu" }, "ready")
    ).toEqual({});
  });
});

describe("where an API refusal belongs", () => {
  const refusal = (status: number, value: Record<string, unknown>) =>
    apiFieldErrors({ status, value });

  test("the same-status refusal, on Status, in the API's words", () => {
    expect(
      refusal(422, {
        code: "status_unchanged",
        message: "Unit sudah berstatus itu",
        field: "status",
      })
    ).toEqual({
      fieldErrors: { status: { message: "Unit sudah berstatus itu" } },
      formError: null,
    });
  });

  test("the blank-reason refusal, on Alasan", () => {
    expect(
      refusal(422, {
        code: "validation_failed",
        message: "Alasan perubahan status wajib diisi",
        issues: [{ field: "reason", message: "wajib diisi" }],
      })
    ).toEqual({
      fieldErrors: { reason: { message: "wajib diisi" } },
      formError: null,
    });
  });

  test("anything else is the dialog's toast", () => {
    expect(
      refusal(404, {
        code: "unit_not_found",
        message: "Unit tidak ditemukan",
      })
    ).toEqual({
      fieldErrors: {},
      formError: { message: "Unit tidak ditemukan" },
    });
    // A request that never arrived has no words of the API's own.
    expect(apiFieldErrors(new TypeError("Failed to fetch"))).toEqual({
      fieldErrors: {},
      formError: { message: null },
    });
  });
});

describe("the field focused first", () => {
  test("is the first wrong one in on-screen order", () => {
    expect(firstInvalidField({ reason: "required", status: "unchanged" })).toBe(
      "status"
    );
    expect(firstInvalidField({ reason: "required" })).toBe("reason");
    expect(firstInvalidField({})).toBeNull();
  });
});

describe("what the dialog sends", () => {
  test("the status and the reason, trimmed", () => {
    expect(
      statusBody({ status: "breakdown", reason: "  ban pecah \n" })
    ).toEqual({ status: "breakdown", reason: "ban pecah" });
  });
});
