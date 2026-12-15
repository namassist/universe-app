import { describe, expect, test } from "bun:test";

import { id as t } from "@/lib/i18n/id";
import { unitStatusFilterFields } from "@/lib/unit-status-filters";

describe("Status Unit's filter fields", () => {
  test("Status offers any of and none of over the statuses, worst first", () => {
    const [status, ...rest] = unitStatusFilterFields(t);
    expect(rest).toEqual([]);
    expect(status).toMatchObject({ key: "status", type: "choice" });
    expect(status!.operators.map((o) => o.value)).toEqual(["in", "notin"]);
    expect(status!.options).toEqual([
      { value: "breakdown", label: t.cmBreakdown },
      { value: "standby", label: t.cmStandby },
      { value: "ready", label: t.cmReady },
    ]);
  });
});
