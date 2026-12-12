import { describe, expect, test } from "bun:test";

import {
  addIntegrationHref,
  apiFieldErrors,
  createBody,
  editBody,
  editIntegrationHref,
  emptyIntegrationForm,
  FIELD_ORDER,
  firstInvalidField,
  formFromClient,
  safeReturnTo,
  splitIps,
  validateFields,
  type IntegrationFormValues,
} from "@/lib/integrations-form-rules";

const today = "2026-12-12";

const valid: IntegrationFormValues = {
  ...emptyIntegrationForm(today),
  name: "HRIS Site",
  scopes: ["employees:read"],
};

describe("field order", () => {
  test("is the on-screen order", () => {
    expect(FIELD_ORDER).toEqual([
      "name",
      "scopes",
      "allowedIps",
      "validFrom",
      "validUntil",
    ]);
  });
});

describe("the blank form", () => {
  test("ticks no access and starts today to a year on", () => {
    const blank = emptyIntegrationForm(today);
    expect(blank.name).toBe("");
    expect(blank.scopes).toEqual([]);
    expect(blank.ips).toBe("");
    expect(blank.validity).toEqual({
      validFrom: "2026-12-12",
      validUntil: "2027-12-12",
      noEnd: false,
    });
  });
});

describe("validateFields", () => {
  test("a complete form has no errors", () => {
    expect(validateFields(valid, today)).toEqual({});
  });

  test("the blank form marks the name and the access group, nothing else", () => {
    expect(validateFields(emptyIntegrationForm(today), today)).toEqual({
      name: "required",
      scopes: "required",
    });
  });

  test("a name of spaces is missing", () => {
    expect(validateFields({ ...valid, name: "   " }, today)).toEqual({
      name: "required",
    });
  });

  test("addresses are optional", () => {
    expect(validateFields({ ...valid, ips: "" }, today)).toEqual({});
  });

  test.each([
    [
      "a missing start lands on the start",
      { validFrom: "", validUntil: "2027-01-01", noEnd: false },
      { validFrom: { problem: "igvNoStart" } },
    ],
    [
      "a missing end lands on the end",
      { validFrom: today, validUntil: "", noEnd: false },
      { validUntil: { problem: "igvNoEnd" } },
    ],
    [
      "an end before the start lands on the end",
      { validFrom: "2026-12-20", validUntil: "2026-12-19", noEnd: false },
      { validUntil: { problem: "igvEndBeforeStart" } },
    ],
    [
      "an end already past lands on the end",
      { validFrom: "2026-12-01", validUntil: "2026-12-11", noEnd: false },
      { validUntil: { problem: "igvEndPast" } },
    ],
    [
      "no end needs no end date",
      { validFrom: today, validUntil: "", noEnd: true },
      {},
    ],
  ] as const)("%s", (_name, validity, expected) => {
    expect(validateFields({ ...valid, validity }, today)).toEqual(expected);
  });
});

describe("firstInvalidField", () => {
  test("is the first in on-screen order, not insertion order", () => {
    expect(firstInvalidField({ scopes: "required", name: "required" })).toBe(
      "name"
    );
  });

  test("with the name filled it is the access group", () => {
    expect(
      firstInvalidField(
        validateFields({ ...emptyIntegrationForm(today), name: "x" }, today)
      )
    ).toBe("scopes");
  });

  test("skips fields that cannot take focus and is null without errors", () => {
    expect(firstInvalidField({})).toBeNull();
    expect(
      firstInvalidField(
        { name: "required", scopes: "required" },
        (k) => k !== "name"
      )
    ).toBe("scopes");
  });
});

describe("apiFieldErrors", () => {
  const refusal = (status: number, code: string, message = "x") => ({
    status,
    value: { code, message },
  });

  test("a taken name (409) lands on the name", () => {
    expect(apiFieldErrors(refusal(409, "name_taken"))).toEqual({
      fieldErrors: { name: "taken" },
      formError: null,
    });
  });

  test.each([
    ["invalid_name", "name"],
    ["invalid_ip", "allowedIps"],
    ["invalid_date", "validFrom"],
    ["invalid_range", "validUntil"],
    ["already_ended", "validUntil"],
  ] as const)("%s (422) lands on %s with the API's words", (code, field) => {
    expect(apiFieldErrors(refusal(422, code, "Kata API"))).toEqual({
      fieldErrors: { [field]: { message: "Kata API" } },
      formError: null,
    });
  });

  test("invalid_date lands on the date the API names, the start when it names none", () => {
    const withField = (field?: string) => ({
      status: 422,
      value: { code: "invalid_date", message: "Tanggal", field },
    });
    expect(apiFieldErrors(withField("validUntil")).fieldErrors).toEqual({
      validUntil: { message: "Tanggal" },
    });
    expect(apiFieldErrors(withField("validFrom")).fieldErrors).toEqual({
      validFrom: { message: "Tanggal" },
    });
    expect(apiFieldErrors(withField()).fieldErrors).toEqual({
      validFrom: { message: "Tanggal" },
    });
    // A field the form does not have changes nothing.
    expect(apiFieldErrors(withField("bogus")).fieldErrors).toEqual({
      validFrom: { message: "Tanggal" },
    });
  });

  test("a 422 validation issue lands on the field it names", () => {
    const { fieldErrors, formError } = apiFieldErrors({
      status: 422,
      value: {
        code: "validation_failed",
        message: "x",
        issues: [{ field: "scopes", message: "Pilih akses" }],
      },
    });
    expect(fieldErrors).toEqual({ scopes: { message: "Pilih akses" } });
    expect(formError).toBeNull();
  });

  test("403, 5xx and a network failure are a toast", () => {
    expect(apiFieldErrors(refusal(403, "forbidden", "No")).formError).toEqual({
      message: "No",
    });
    expect(apiFieldErrors({ status: 500, value: null }).formError).toEqual({
      message: null,
    });
    expect(apiFieldErrors(new TypeError("Failed to fetch"))).toEqual({
      fieldErrors: {},
      formError: { message: null },
    });
  });
});

describe("createBody", () => {
  test("trims the name and splits the addresses on commas and spaces", () => {
    expect(
      createBody({
        ...valid,
        name: "  HRIS Site ",
        ips: "10.0.0.1, 10.0.0.2  10.0.0.3",
      })
    ).toEqual({
      name: "HRIS Site",
      scopes: ["employees:read"],
      allowedIps: ["10.0.0.1", "10.0.0.2", "10.0.0.3"],
      validFrom: "2026-12-12",
      validUntil: "2027-12-12",
    });
  });

  test("a ticked No end sends a null end", () => {
    expect(
      createBody({
        ...valid,
        validity: { validFrom: today, validUntil: "2027-01-01", noEnd: true },
      }).validUntil
    ).toBeNull();
  });

  test("splitIps ignores empty entries", () => {
    expect(splitIps(" , ,")).toEqual([]);
  });
});

describe("returning to the list", () => {
  test("accepts the list path with its query", () => {
    expect(safeReturnTo("/integrations?status=in.ending&page=2")).toBe(
      "/integrations?status=in.ending&page=2"
    );
  });

  test.each([
    undefined,
    ["/integrations"],
    "https://evil.example/integrations",
    "//evil.example",
    "/users",
    "/integrations/new",
    "/integrations\\x",
  ])("falls back to the bare list for %p", (raw) => {
    expect(safeReturnTo(raw)).toBe("/integrations");
  });

  test("the add link carries the list view", () => {
    const here = "/integrations?q=hris&page=2";
    expect(addIntegrationHref(here)).toBe(
      `/integrations/new?returnTo=${encodeURIComponent(here)}`
    );
  });
});

describe("editing a client", () => {
  const record = {
    name: "HRIS Site",
    scopes: ["employees:read"],
    allowedIps: ["10.0.0.1", "10.0.0.2"],
    validFrom: "2026-11-01",
    validUntil: "2027-01-31" as string | null,
  };
  const initial = formFromClient(record);

  test("the form opens on the record's own values", () => {
    expect(initial).toEqual({
      name: "HRIS Site",
      scopes: ["employees:read"],
      ips: "10.0.0.1, 10.0.0.2",
      validity: {
        validFrom: "2026-11-01",
        validUntil: "2027-01-31",
        noEnd: false,
      },
    });
  });

  test("a client with no end opens with Tanpa batas ticked", () => {
    expect(formFromClient({ ...record, validUntil: null }).validity).toEqual({
      validFrom: "2026-11-01",
      validUntil: "",
      noEnd: true,
    });
  });

  test("a scope this build does not know is not offered back", () => {
    expect(
      formFromClient({ ...record, scopes: ["employees:read", "roster:write"] })
        .scopes
    ).toEqual(["employees:read"]);
  });

  test("an untouched form sends nothing", () => {
    expect(editBody(initial, initial)).toEqual({});
  });

  test("only what changed is sent", () => {
    expect(editBody(initial, { ...initial, name: "  Baru " })).toEqual({
      name: "Baru",
    });
    expect(editBody(initial, { ...initial, ips: "10.0.0.9" })).toEqual({
      allowedIps: ["10.0.0.9"],
    });
    expect(editBody(initial, { ...initial, ips: "" })).toEqual({
      allowedIps: [],
    });
    expect(
      editBody(initial, {
        ...initial,
        validity: { ...initial.validity, validFrom: "2026-11-05" },
      })
    ).toEqual({ validFrom: "2026-11-05" });
    expect(
      editBody(initial, {
        ...initial,
        validity: { ...initial.validity, validUntil: "2027-06-30" },
      })
    ).toEqual({ validUntil: "2027-06-30" });
  });

  test("the same addresses in another order or spacing are no change", () => {
    expect(editBody(initial, { ...initial, ips: "10.0.0.2 10.0.0.1" })).toEqual(
      {}
    );
  });

  test("ticking Tanpa batas sends a null end; with it ticked already, nothing", () => {
    expect(
      editBody(initial, {
        ...initial,
        validity: { ...initial.validity, noEnd: true },
      })
    ).toEqual({ validUntil: null });
    const open = formFromClient({ ...record, validUntil: null });
    expect(editBody(open, open)).toEqual({});
    // A date typed into a disabled, ticked box is not an end.
    expect(
      editBody(open, {
        ...open,
        validity: { ...open.validity, validUntil: "2027-01-01" },
      })
    ).toEqual({});
  });

  test("access changes are sent as the list", () => {
    expect(editBody(initial, { ...initial, scopes: [] })).toEqual({
      scopes: [],
    });
  });

  describe("the dates are judged only when changed", () => {
    const expired = formFromClient({
      ...record,
      validFrom: "2026-11-01",
      validUntil: "2026-12-01",
    });

    test("an expired client's other fields validate", () => {
      expect(
        validateFields({ ...expired, name: "Nama Baru" }, today, expired)
      ).toEqual({});
    });

    test("without the initial values the same end is past", () => {
      expect(validateFields(expired, today)).toEqual({
        validUntil: { problem: "igvEndPast" },
      });
    });

    test("a changed end is judged", () => {
      expect(
        validateFields(
          {
            ...expired,
            validity: { ...expired.validity, validUntil: "2026-12-05" },
          },
          today,
          expired
        )
      ).toEqual({ validUntil: { problem: "igvEndPast" } });
    });

    test("a changed start still has to precede the kept end", () => {
      expect(
        validateFields(
          {
            ...expired,
            validity: { ...expired.validity, validFrom: "2026-12-05" },
          },
          today,
          expired
        )
      ).toEqual({ validUntil: { problem: "igvEndBeforeStart" } });
    });

    test("the name and access are still required", () => {
      expect(
        validateFields({ ...expired, name: " ", scopes: [] }, today, expired)
      ).toEqual({ name: "required", scopes: "required" });
    });
  });

  test("the edit link carries the list view and the id", () => {
    const here = "/integrations?status=in.ending";
    expect(editIntegrationHref("abc-123", here)).toBe(
      `/integrations/abc-123/edit?returnTo=${encodeURIComponent(here)}`
    );
  });

  test("API refusals of an edit land where the add's do", () => {
    expect(
      apiFieldErrors({
        status: 409,
        value: { code: "name_taken", message: "x" },
      }).fieldErrors
    ).toEqual({ name: "taken" });
    // A revoked client belongs to no field: a toast.
    expect(
      apiFieldErrors({
        status: 409,
        value: { code: "already_revoked", message: "Dicabut" },
      })
    ).toEqual({ fieldErrors: {}, formError: { message: "Dicabut" } });
  });
});
