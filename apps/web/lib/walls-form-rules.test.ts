import { describe, expect, test } from "bun:test";

import {
  addWallHref,
  apiFieldErrors,
  createWallBody,
  editWallBody,
  editWallHref,
  emptyWallForm,
  FIELD_ORDER,
  firstInvalidField,
  formFromWall,
  safeReturnTo,
  switchSubject,
  validateWall,
  wallFormChanged,
  wallName,
  type WallContext,
  type WallFormValues,
} from "@/lib/walls-form-rules";

const FLEETS = [
  { id: "f1", leaderCode: "EX-1" },
  { id: "f2", leaderCode: "EX-2" },
];
const UNITS = [
  { id: "u1", code: "DT-01" },
  { id: "u2", code: "DT-02" },
] as never;

const ctx = (patch: Partial<WallContext> = {}): WallContext => ({
  kind: "fleet",
  locked: false,
  fleets: FLEETS,
  unitOptions: UNITS,
  ...patch,
});
const att = ctx({ kind: "att" });

const blank = emptyWallForm("DSP-F09");
const withPicks: WallFormValues = { ...blank, fleetIds: ["f2", "f1"] };
const unitWall: WallFormValues = {
  ...blank,
  subject: "unit",
  unitIds: ["u2", "u1"],
};

describe("field order", () => {
  test("the first wrong field is the ID, then the pickers, the dwell, the name", () => {
    expect(FIELD_ORDER).toEqual([
      "id",
      "unitIds",
      "fleetIds",
      "rotateSeconds",
      "name",
    ]);
  });
});

describe("the blank form", () => {
  test("opens on today's defaults with the suggested ID", () => {
    expect(blank).toEqual({
      id: "DSP-F09",
      name: "",
      subject: "fleet",
      layout: "slideshow",
      cardLayout: "overlay",
      slideGrid: "6x2",
      fleetIds: [],
      unitIds: [],
      rotate: "30",
      runTexts: [],
      sound: false,
      active: true,
    });
  });

  test("a failed suggestion leaves the ID empty, for the admin to type", () => {
    expect(emptyWallForm("").id).toBe("");
  });
});

describe("validateWall", () => {
  test("a fleet wall with no picks and a name is valid; empty picks mean every formation", () => {
    expect(validateWall({ ...blank, name: "Ruang Kendali" }, ctx())).toEqual(
      {}
    );
  });

  test("an empty ID is required when adding", () => {
    expect(validateWall({ ...withPicks, id: "  " }, ctx()).id).toBe("required");
  });

  test("the ID of a saved wall is not judged: it is fixed", () => {
    expect(
      validateWall({ ...withPicks, id: "" }, ctx({ editing: true }))
    ).toEqual({});
  });

  test("name is required on Display Attendance", () => {
    expect(validateWall(blank, att)).toEqual({ name: "required" });
    expect(validateWall({ ...blank, name: " " }, att)).toEqual({
      name: "required",
    });
    expect(validateWall({ ...blank, name: "TV Gate" }, att)).toEqual({});
  });

  test("on Display Fleet an empty name is filled from the picks", () => {
    expect(validateWall(withPicks, ctx())).toEqual({});
    expect(validateWall(unitWall, ctx())).toEqual({});
  });

  test("with nothing to name it after, the name is required on Display Fleet too", () => {
    expect(validateWall(blank, ctx())).toEqual({ name: "required" });
  });

  test("a unit wall needs a unit Fleet Setting still offers", () => {
    expect(validateWall({ ...unitWall, unitIds: [] }, ctx()).unitIds).toBe(
      "required"
    );
    expect(
      validateWall({ ...unitWall, unitIds: ["gone"], name: "x" }, ctx()).unitIds
    ).toBe("required");
    expect(
      validateWall({ ...unitWall, unitIds: ["gone", "u1"] }, ctx())
    ).toEqual({});
  });

  test.each([
    ["30", false],
    ["3", false],
    ["600", false],
    ["2", true],
    ["601", true],
    ["", true],
    ["abc", true],
    ["12.5", true],
    ["-5", true],
  ])("a dwell of %p is outside 3 to 600 seconds: %p", (rotate, wrong) => {
    const errors = validateWall({ ...withPicks, rotate }, ctx());
    expect(errors.rotateSeconds).toBe(wrong ? "range" : undefined);
  });

  test("a built-in wall's locked form judges only its dwell", () => {
    const locked = ctx({ locked: true, editing: true });
    const wall = { ...blank, id: "DSP-F-SUP", name: "Fleet Support" };
    expect(validateWall(wall, locked)).toEqual({});
    expect(validateWall({ ...wall, rotate: "1" }, locked)).toEqual({
      rotateSeconds: "range",
    });
  });

  test("every wrong field is reported at once", () => {
    expect(
      validateWall(
        { ...unitWall, id: "", unitIds: [], rotate: "0", name: "" },
        ctx()
      )
    ).toEqual({ id: "required", unitIds: "required", rotateSeconds: "range" });
  });
});

describe("firstInvalidField", () => {
  test("is the first in on-screen order, not insertion order", () => {
    expect(
      firstInvalidField({
        name: "required",
        rotateSeconds: "range",
        unitIds: "required",
        id: "taken",
      })
    ).toBe("id");
    expect(
      firstInvalidField({
        name: "required",
        rotateSeconds: "range",
        unitIds: "required",
      })
    ).toBe("unitIds");
    expect(
      firstInvalidField({ name: "required", rotateSeconds: "range" })
    ).toBe("rotateSeconds");
  });

  test("skips fields that cannot take focus and is null without errors", () => {
    expect(firstInvalidField({})).toBeNull();
    expect(
      firstInvalidField(
        { name: "required", rotateSeconds: "range" },
        (key) => key !== "rotateSeconds"
      )
    ).toBe("name");
  });
});

describe("the name a wall is saved under", () => {
  test("a typed name wins, trimmed", () => {
    expect(wallName({ ...withPicks, name: "  Pit A " }, ctx())).toBe("Pit A");
  });

  test("a formation wall is named for its first pick and the rest", () => {
    expect(wallName({ ...withPicks, fleetIds: ["f2"] }, ctx())).toBe(
      "Fleet EX-2"
    );
    expect(wallName(withPicks, ctx())).toBe("Fleet EX-2 +1");
  });

  test("a unit wall is named for its first live unit and the rest", () => {
    expect(wallName(unitWall, ctx())).toBe("Unit DT-02 +1");
    expect(wallName({ ...unitWall, unitIds: ["gone", "u1"] }, ctx())).toBe(
      "Unit DT-01"
    );
  });

  test("an attendance wall is never named for picks", () => {
    expect(wallName({ ...withPicks }, att)).toBe("");
  });
});

describe("the bodies", () => {
  test("a formation wall adding: its picks, no unit picks, texts without blanks", () => {
    expect(
      createWallBody(
        {
          ...withPicks,
          id: " DSP-F09 ",
          layout: "monitor-2",
          cardLayout: "identity",
          sound: true,
          rotate: "45",
          runTexts: [
            { text: " Helm ", color: "Cyan" },
            { text: "   ", color: "Merah" },
          ],
        },
        ctx()
      )
    ).toEqual({
      id: "DSP-F09",
      name: "Fleet EX-2 +1",
      kind: "fleet",
      active: true,
      rotateSeconds: 45,
      layout: "monitor-2",
      cardLayout: "identity",
      slideGrid: "6x2",
      sound: true,
      subject: "fleet",
      fleetIds: ["f2", "f1"],
      runTexts: [{ text: " Helm ", color: "Cyan" }],
    });
  });

  test("a unit wall adding: slideshow, live units in screen order, no formations", () => {
    expect(
      createWallBody(
        {
          ...unitWall,
          unitIds: ["gone", "u2", "u1"],
          slideGrid: "6x3",
          layout: "monitor-4",
        },
        ctx()
      )
    ).toEqual({
      id: "DSP-F09",
      name: "Unit DT-02 +1",
      kind: "fleet",
      active: true,
      rotateSeconds: 30,
      layout: "slideshow",
      cardLayout: "overlay",
      slideGrid: "6x3",
      sound: false,
      subject: "unit",
      unitIds: ["u2", "u1"],
      runTexts: [],
    });
  });

  test("a formation wall never carries a third row", () => {
    expect(
      createWallBody({ ...withPicks, slideGrid: "6x3" }, ctx()).slideGrid
    ).toBe("6x2");
  });

  test("an attendance wall is a slideshow with overlay cards and no picks", () => {
    expect(
      createWallBody(
        {
          ...blank,
          name: "TV Gate",
          layout: "monitor-4",
          cardLayout: "identity",
        },
        att
      )
    ).toEqual({
      id: "DSP-F09",
      name: "TV Gate",
      kind: "att",
      active: true,
      rotateSeconds: 30,
      layout: "slideshow",
      cardLayout: "overlay",
      slideGrid: "6x2",
      sound: false,
      fleetIds: [],
      runTexts: [],
    });
  });

  test("editing a formation wall sends the picks of what it shows, and no id or kind", () => {
    const body = editWallBody(withPicks, ctx({ editing: true }));
    expect(body).toMatchObject({
      name: "Fleet EX-2 +1",
      subject: "fleet",
      fleetIds: ["f2", "f1"],
    });
    expect(body).not.toHaveProperty("id");
    expect(body).not.toHaveProperty("kind");
    expect(body).not.toHaveProperty("unitIds");
  });

  test("editing a unit wall sends its units, not formations", () => {
    const body = editWallBody(unitWall, ctx({ editing: true }));
    expect(body).toMatchObject({ subject: "unit", unitIds: ["u2", "u1"] });
    expect(body).not.toHaveProperty("fleetIds");
  });

  test("editing a built-in wall sends no subject: it is not asked", () => {
    const body = editWallBody(
      { ...blank, id: "DSP-F-SUP", name: "Fleet Support", slideGrid: "6x3" },
      ctx({ locked: true, editing: true })
    );
    expect(body).toMatchObject({ slideGrid: "6x3", fleetIds: [] });
    expect(body).not.toHaveProperty("subject");
    expect(body).not.toHaveProperty("unitIds");
  });

  test("editing an attendance wall sends no picks but the empty formation list", () => {
    const body = editWallBody(
      { ...blank, name: "TV Gate" },
      {
        ...att,
        editing: true,
      }
    );
    expect(body.fleetIds).toEqual([]);
    expect(body).not.toHaveProperty("subject");
  });

  test("an emptied text list is sent, which hands the wall back to the master texts", () => {
    expect(
      editWallBody(
        { ...withPicks, runTexts: [{ text: "", color: "Cyan" }] },
        ctx({ editing: true })
      ).runTexts
    ).toEqual([]);
  });
});

describe("opening a saved wall", () => {
  const saved = {
    id: "DSP-F03",
    name: "Pit B",
    subject: "unit" as const,
    layout: "slideshow" as const,
    cardLayout: "identity" as const,
    slideGrid: "6x3" as const,
    fleetIds: [],
    unitIds: ["u1", "gone"],
    unitCodes: ["DT-01", "DT-99"],
    rotateSeconds: 20,
    runTexts: [{ text: "Helm", color: "Putih" as const }],
    sound: true,
    active: false,
  };

  test("the form opens on the wall's own values, the dwell as typed text", () => {
    expect(formFromWall(saved)).toEqual({
      id: "DSP-F03",
      name: "Pit B",
      subject: "unit",
      layout: "slideshow",
      cardLayout: "identity",
      slideGrid: "6x3",
      fleetIds: [],
      unitIds: ["u1", "gone"],
      rotate: "20",
      runTexts: [{ text: "Helm", color: "Putih" }],
      sound: true,
      active: false,
    });
  });

  test("a pick Fleet Setting no longer offers is dropped on save", () => {
    const form = formFromWall(saved);
    expect(editWallBody(form, ctx({ editing: true }))).toMatchObject({
      unitIds: ["u1"],
    });
  });
});

describe("switching the subject", () => {
  test("to a unit wall starts the formation picks over and goes back to a slideshow", () => {
    const monitor = { ...withPicks, layout: "monitor-4" as const };
    expect(switchSubject(monitor, "unit")).toMatchObject({
      subject: "unit",
      fleetIds: [],
      layout: "slideshow",
    });
  });

  test("to a formation wall starts the unit picks over and goes back to two rows", () => {
    expect(
      switchSubject({ ...unitWall, slideGrid: "6x3" }, "fleet")
    ).toMatchObject({ subject: "fleet", unitIds: [], slideGrid: "6x2" });
  });
});

describe("unsaved changes", () => {
  test("an untouched form is clean, a changed one is not, a reverted one is clean again", () => {
    const initial = emptyWallForm("DSP-F09");
    expect(wallFormChanged(initial, { ...initial })).toBe(false);
    expect(wallFormChanged(initial, { ...initial, name: "x" })).toBe(true);
    expect(wallFormChanged(initial, { ...initial, name: "" })).toBe(false);
    expect(wallFormChanged(initial, { ...initial, fleetIds: ["f1"] })).toBe(
      true
    );
    expect(
      wallFormChanged(initial, {
        ...initial,
        runTexts: [{ text: "", color: "Cyan" }],
      })
    ).toBe(true);
    expect(wallFormChanged(initial, { ...initial, active: false })).toBe(true);
  });

  test("picks in another order are a change: the order is the layout", () => {
    const initial = { ...blank, fleetIds: ["f1", "f2"] };
    expect(
      wallFormChanged(initial, { ...initial, fleetIds: ["f2", "f1"] })
    ).toBe(true);
  });
});

describe("apiFieldErrors", () => {
  const refusal = (status: number, code: string, message = "x") => ({
    status,
    value: { code, message },
  });

  test("an ID already in use (409) lands on the ID", () => {
    expect(apiFieldErrors(refusal(409, "device_exists"))).toEqual({
      fieldErrors: { id: "taken" },
      formError: null,
    });
  });

  test.each([
    ["reserved_id", "id"],
    ["units_required", "unitIds"],
    ["unit_not_in_fleet_setting", "unitIds"],
    ["fleet_not_found", "fleetIds"],
  ] as const)("%s (422) lands on %s with the API's words", (code, field) => {
    expect(apiFieldErrors(refusal(422, code, "Kata API"))).toEqual({
      fieldErrors: { [field]: { message: "Kata API" } },
      formError: null,
    });
  });

  test("a validation issue lands on the field it names", () => {
    const issue = (field: string) =>
      apiFieldErrors({
        status: 422,
        value: {
          code: "validation_failed",
          message: "x",
          issues: [{ field, message: "Salah" }],
        },
      });
    for (const field of ["id", "name", "rotateSeconds", "unitIds"] as const)
      expect(issue(field)).toEqual({
        fieldErrors: { [field]: { message: "Salah" } },
        formError: null,
      });
  });

  test.each([
    "device_locked",
    "subject_mismatch",
    "unit_wall_slideshow_only",
    "slide_grid_built_in_only",
  ])("%s is a toast: the form never sends what causes it", (code) => {
    expect(apiFieldErrors(refusal(422, code, "Ditolak"))).toEqual({
      fieldErrors: {},
      formError: { message: "Ditolak" },
    });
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

describe("returning to the list", () => {
  test("accepts the menu's own list path with its query", () => {
    expect(safeReturnTo("fleet", "/display-fleet?q=ex&page=2")).toBe(
      "/display-fleet?q=ex&page=2"
    );
    expect(safeReturnTo("att", "/display-attendance?status=in.inactive")).toBe(
      "/display-attendance?status=in.inactive"
    );
  });

  test.each([
    undefined,
    ["/display-fleet"],
    "https://evil.example/display-fleet",
    "//evil.example",
    "/display-attendance?page=2",
    "/display-fleet/new",
    "/display-fleet\\x",
  ])("falls back to the bare list for %p", (raw) => {
    expect(safeReturnTo("fleet", raw)).toBe("/display-fleet");
  });

  test("the add and edit links carry the list view the admin is leaving", () => {
    const here = "/display-fleet?q=ex&page=2";
    expect(addWallHref("fleet", here)).toBe(
      `/display-fleet/new?returnTo=${encodeURIComponent(here)}`
    );
    expect(editWallHref("att", "DSP-A01", "/display-attendance")).toBe(
      `/display-attendance/DSP-A01/edit?returnTo=${encodeURIComponent("/display-attendance")}`
    );
  });

  test("an ID with a slash or a space is one path segment", () => {
    expect(editWallHref("fleet", "A/B C", "/display-fleet")).toContain(
      "/display-fleet/A%2FB%20C/edit"
    );
  });
});
