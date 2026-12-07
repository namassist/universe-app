/**
 * The pass rule — the one question everything downstream asks: may this person
 * take a unit on this shift?
 *
 * Most of what is pinned here is a refusal. The rule's value is not that it
 * passes 90% of readings; it is that it refuses the 234 rows in seven days of
 * live data where savera's own two verdicts disagree — `FTW aman` sitting
 * beside a sleep category that forbids work. Reading `ftw_decision` alone, the
 * obvious implementation, puts all 234 on a machine.
 *
 * `judge` is pure. The database appears only in the deadline lookup, which has
 * its own suite at the bottom.
 *
 *   bun --env-file=.env test src/modules/readiness/test/model.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";

import { db, schema } from "../../../db/index";
import {
  deadlinePassed,
  fingerInDeadline,
  ftwDeadline,
  judge,
  shiftIn,
} from "../model";

/** Uploaded before the 04:45 gate, so lateness never confuses another test. */
const PUNCTUAL = "2026-08-29 04:20:00";

/** A reading that passes, so each test can spoil exactly one thing. */
const ok = {
  ftw: {
    ftwDecision: "FTW aman",
    sleepCategory: "Dapat Bekerja",
    sentAt: PUNCTUAL,
  },
  finger: { firstInAt: "2026-08-29 05:01:00" },
  requiresFtw: true,
  deadline: "05:15:00",
  ftwDeadline: "04:45:00",
};

describe("a late upload", () => {
  test("is refused even when savera says the person is fit", () => {
    // The whole point of the value: `FTW aman` + `Dapat Bekerja` is a pass on
    // every axis savera measures, and it still must not place anyone, because
    // nobody judged them before the shift was decided.
    const v = judge({
      ...ok,
      ftw: { ...ok.ftw, sentAt: "2026-08-29 05:19:00" },
    });
    expect(v.ftw).toBe("late");
    expect(v.passed).toBe(false);
  });

  test("is its own verdict, not folded into fail", () => {
    // `fail` is a medical answer and `late` an administrative one. A screen
    // that showed both as "gagal" would send a supervisor looking for a sick
    // operator who is standing in front of them, fit and holding a phone.
    const late = judge({
      ...ok,
      ftw: { ...ok.ftw, sentAt: "2026-08-29 05:19:00" },
    });
    const unfit = judge({
      ...ok,
      ftw: { ...ok.ftw, sleepCategory: "Tidak Boleh Bekerja" },
    });
    expect(late.ftw).toBe("late");
    expect(unfit.ftw).toBe("fail");
  });

  test("is decided by the timeline, not by a fixed hour", () => {
    const at0500 = { ...ok.ftw, sentAt: "2026-08-29 05:00:00" };
    expect(judge({ ...ok, ftw: at0500 }).ftw).toBe("late");
    // Move the gate and the same upload becomes punctual.
    expect(judge({ ...ok, ftw: at0500, ftwDeadline: "05:15:00" }).ftw).toBe(
      "pass"
    );
  });

  test("closes at the deadline, which is not the last moment through it", () => {
    expect(
      judge({ ...ok, ftw: { ...ok.ftw, sentAt: "2026-08-29 04:44:59" } }).ftw
    ).toBe("pass");
    expect(
      judge({ ...ok, ftw: { ...ok.ftw, sentAt: "2026-08-29 04:45:00" } }).ftw
    ).toBe("late");
  });

  test("does not apply to a unit that asks for no FTW", () => {
    const v = judge({
      ...ok,
      requiresFtw: false,
      ftw: { ...ok.ftw, sentAt: "2026-08-29 05:19:00" },
    });
    expect(v.ftw).toBe("not-required");
    expect(v.passed).toBe(true);
  });

  test("a reading with no upload time is judged on its verdict alone", () => {
    // savera has always sent one. Inventing lateness from a null would fail
    // people for a gap in our own record rather than for anything they did.
    const v = judge({ ...ok, ftw: { ...ok.ftw, sentAt: null } });
    expect(v.ftw).toBe("pass");
    expect(v.sentAt).toBeNull();
  });

  test("reports the upload time, so a screen can say how late", () => {
    const v = judge({
      ...ok,
      ftw: { ...ok.ftw, sentAt: "2026-08-29 05:19:42" },
    });
    expect(v.sentAt).toBe("05:19:42");
  });
});

describe("fingerprint", () => {
  test("a tap before the deadline passes", () => {
    expect(judge(ok).finger).toBe("pass");
    expect(judge(ok).passed).toBe(true);
  });

  test("a tap after the deadline is late, not absent", () => {
    const v = judge({ ...ok, finger: { firstInAt: "2026-08-29 05:16:00" } });
    expect(v.finger).toBe("late");
    expect(v.passed).toBe(false);
  });

  test("a tap exactly on the deadline is late — the deadline is a bound", () => {
    expect(
      judge({ ...ok, finger: { firstInAt: "2026-08-29 05:15:00" } }).finger
    ).toBe("late");
  });

  test("no reading at all is missing", () => {
    expect(judge({ ...ok, finger: null }).finger).toBe("missing");
  });

  test("a row with only an OUT tap is missing, not late", () => {
    // 991 rows in seven days look like this — night workers whose day begins
    // with the tap that ends the previous shift. They did not fail to arrive
    // on time; this reading says nothing about their arrival at all.
    expect(judge({ ...ok, finger: { firstInAt: null } }).finger).toBe(
      "missing"
    );
  });

  test("reports the tap time — this is what FCFS orders by", () => {
    expect(judge(ok).tappedAt).toBe("05:01:00");
    expect(judge({ ...ok, finger: null }).tappedAt).toBeNull();
  });

  test("the night deadline judges a night tap", () => {
    const night = {
      ...ok,
      finger: { firstInAt: "2026-08-29 17:02:00" },
      deadline: "17:15:00",
    };
    expect(judge(night).passed).toBe(true);
    // The same tap against the morning deadline is the bug this prevents:
    // one global deadline would fail every night operator, every day.
    expect(judge({ ...night, deadline: "05:15:00" }).finger).toBe("late");
  });
});

describe("which IN tap belongs to the shift", () => {
  /*
   * The wrong-button case, from live data (owner, 2026-08-30): a night worker
   * finishing the previous shift taps OUT at 06:20 and presses IN as well.
   * Taking the earliest IN of the calendar day made that 06:20 their arrival
   * for the evening shift — comfortably before the 17:15 gate, so the board
   * passed six people who had not turned up yet.
   */
  const doubleTapped = {
    firstInAt: "2026-08-30 06:20:29",
    firstInIp: "10.0.0.1",
    firstInPmAt: "2026-08-30 17:08:09",
    firstInPmIp: "10.0.0.2",
  };

  test("a night shift reads the afternoon tap, not the morning one", () => {
    expect(shiftIn(doubleTapped, "night")).toEqual({
      firstInAt: "2026-08-30 17:08:09",
      firstInIp: "10.0.0.2",
    });
  });

  test("a day shift still reads the morning tap", () => {
    expect(shiftIn(doubleTapped, "day")).toEqual({
      firstInAt: "2026-08-30 06:20:29",
      firstInIp: "10.0.0.1",
    });
  });

  test("no afternoon tap is missing, never the morning one as a fallback", () => {
    // Two of the six had no evening tap at all: they went home and did not
    // come back. "Missing" is the honest answer; falling back to 05:40 would
    // report them present for a shift nobody saw them at.
    expect(
      shiftIn({ firstInAt: "2026-08-30 05:40:36", firstInPmAt: null }, "night")
    ).toEqual({ firstInAt: null, firstInIp: null });
  });

  test("the judged verdict follows the tap that was chosen", () => {
    const night = { ...ok, deadline: "17:15:00" };
    // 17:16:11 against a 17:15 gate — late, where the morning tap said pass.
    expect(
      judge({
        ...night,
        finger: shiftIn(
          {
            firstInAt: "2026-08-30 06:07:17",
            firstInPmAt: "2026-08-30 17:16:11",
          },
          "night"
        ),
      }).finger
    ).toBe("late");
  });

  test("no reading at all stays null rather than becoming an empty tap", () => {
    expect(shiftIn(null, "night")).toBeNull();
  });
});

describe("FTW", () => {
  test("passes only when both verdicts agree", () => {
    expect(judge(ok).ftw).toBe("pass");
  });

  test("refuses a safe decision whose sleep verdict forbids work", () => {
    // 105 rows in seven days. The single most important assertion in the file.
    const v = judge({
      ...ok,
      ftw: {
        ftwDecision: "FTW aman",
        sleepCategory: "Tidak Boleh Bekerja",
        sentAt: PUNCTUAL,
      },
    });
    expect(v.ftw).toBe("fail");
    expect(v.passed).toBe(false);
  });

  test("refuses the two rest categories — no conditional pass", () => {
    for (const category of [
      "Istirahat Minimal 1 Jam",
      "Istirahat Minimal 2 Jam",
    ]) {
      expect(
        judge({
          ...ok,
          ftw: {
            ftwDecision: "FTW aman",
            sleepCategory: category,
            sentAt: PUNCTUAL,
          },
        }).ftw
      ).toBe("fail");
    }
  });

  test("refuses a good sleep verdict when the form was not filled", () => {
    expect(
      judge({
        ...ok,
        ftw: {
          ftwDecision: "Belum mengisi FTW",
          sleepCategory: "Dapat Bekerja",
          sentAt: PUNCTUAL,
        },
      }).ftw
    ).toBe("fail");
  });

  test("no FTW row is a failure, not an exemption", () => {
    const v = judge({ ...ok, ftw: null });
    expect(v.ftw).toBe("missing");
    expect(v.passed).toBe(false);
  });

  test("ignores casing and stray whitespace", () => {
    expect(
      judge({
        ...ok,
        ftw: {
          ftwDecision: "  ftw aman ",
          sleepCategory: "DAPAT BEKERJA",
          sentAt: PUNCTUAL,
        },
      }).ftw
    ).toBe("pass");
  });

  test("a value savera has reworded is unreadable, and never a pass", () => {
    // The reason these are text and not an enum: savera's rules are
    // operator-configurable. A reworded verdict must surface as something we
    // cannot read, not as a quiet failure that empties the board with no clue.
    for (const bad of [
      { ftwDecision: "Aman", sleepCategory: "Dapat Bekerja", sentAt: PUNCTUAL },
      {
        ftwDecision: "FTW aman",
        sleepCategory: "Boleh Kerja",
        sentAt: PUNCTUAL,
      },
      { ftwDecision: null, sleepCategory: "Dapat Bekerja", sentAt: PUNCTUAL },
    ]) {
      const v = judge({ ...ok, ftw: bad });
      expect(v.ftw).toBe("unreadable");
      expect(v.passed).toBe(false);
    }
  });
});

describe("a unit that does not require FTW", () => {
  test("passes on the tap alone", () => {
    const v = judge({ ...ok, ftw: null, requiresFtw: false });
    expect(v.ftw).toBe("not-required");
    expect(v.passed).toBe(true);
  });

  test("still needs the tap", () => {
    expect(
      judge({ ...ok, ftw: null, finger: null, requiresFtw: false }).passed
    ).toBe(false);
  });

  test("is not failed by an FTW verdict it never needed", () => {
    const v = judge({
      ...ok,
      ftw: {
        ftwDecision: "Belum mengisi FTW",
        sleepCategory: "Tidak Boleh Bekerja",
        sentAt: PUNCTUAL,
      },
      requiresFtw: false,
    });
    expect(v.ftw).toBe("not-required");
    expect(v.passed).toBe(true);
  });
});

/* ------------------------------------------------- the deadline lookup */

const made: string[] = [];

beforeAll(async () => {
  const rows = await db
    .insert(schema.timelineStages)
    .values([
      {
        name: `ZZ uji finger ${crypto.randomUUID().slice(0, 8)}`,
        at: "09:09:00",
        action: "finger-in",
        shift: "day",
        active: false,
      },
    ])
    .returning({ id: schema.timelineStages.id });
  made.push(...rows.map((r) => r.id));
});

afterAll(async () => {
  if (made.length)
    await db
      .delete(schema.timelineStages)
      .where(inArray(schema.timelineStages.id, made));
});

describe("whether a gate has already closed", () => {
  const SHIFT = "2026-09-10";
  /** A moment on the shift's own day, local like everything else here. */
  const at = (hhmmss: string, date = SHIFT) => new Date(`${date}T${hhmmss}`);

  test("before the gate, it is still open", () => {
    expect(deadlinePassed("05:25:00", SHIFT, at("04:10:00"))).toBe(false);
  });

  test("after the gate, it is closed", () => {
    expect(deadlinePassed("05:25:00", SHIFT, at("06:00:00"))).toBe(true);
  });

  /* The same edge `judgeFinger` takes: the deadline is the moment the gate
     closes, not the last moment through it. Disagreeing here would show
     "Belum" beside a board that had already written the person off. */
  test("on the stroke of the gate, it is closed", () => {
    expect(deadlinePassed("05:25:00", SHIFT, at("05:25:00"))).toBe(true);
  });

  /*
   * The case bare clock strings get wrong, and the reason the shift's date is
   * a parameter at all. `currentShift` reports the small hours as *yesterday's*
   * night shift, so at 01:00 the wall is still showing gates that shut at
   * 17:22 the evening before. Comparing "01:00:00" against "17:22:00" would
   * call them open and spend four hours telling a finished shift it has time.
   */
  test("past midnight, last evening's gates are shut", () => {
    expect(
      deadlinePassed("17:22:00", SHIFT, at("01:00:00", "2026-09-11"))
    ).toBe(true);
  });

  /* A timeline that cannot say when a gate closes cannot say it has closed
     either. The wall drops its badges entirely in that state, so this is a
     floor rather than a case anyone should meet. */
  test("an unconfigured gate has not closed", () => {
    expect(deadlinePassed(null, SHIFT, at("23:59:00"))).toBe(false);
  });
});

describe("the deadline comes from the master timeline", () => {
  test("reads the seeded day and night deadlines", async () => {
    expect(await fingerInDeadline("day")).toBe("05:25:00");
    expect(await fingerInDeadline("night")).toBe("17:25:00");
  });

  test("ignores a deactivated stage", async () => {
    // The inactive 09:09 row above must not win over the real 05:25 one.
    expect(await fingerInDeadline("day")).toBe("05:25:00");
  });

  test("reads the upload deadline from its own stage", async () => {
    // `ftw-deadline` was a no-op marker until it became the rule for `late`.
    // It is a different stage from `finger-in` and must be read as one.
    expect(await ftwDeadline("day")).toBe("05:22:00");
    expect(await ftwDeadline("night")).toBe("17:22:00");
  });
});
