/**
 * The words on the lock screen, for every kind of a person's notice
 * (docs/prd.md, Mobile app → Notifications on the phone).
 *
 *   bun test src/notices/push-text.test.ts
 */

import { describe, expect, test } from "bun:test";

import { pushText } from "./push-text";

/** 19:00 on 5 December, the evening a plan reminder goes out. */
const EVENING = new Date("2026-12-05T19:00:00");

describe("the seat", () => {
  test("names the unit, area and bus", () => {
    expect(
      pushText({
        kind: "seat-assigned",
        date: "2026-12-06",
        shift: "day",
        params: { unit: "RD5001", area: "PIT 1", bus: "BUS 3", fleet: null },
      })
    ).toEqual({
      title: "Unit kamu: RD5001",
      body: "Shift siang 6 Des · Area PIT 1 · Bus BUS 3",
    });
  });
});

describe("the PLAN", () => {
  test("a unit given says which", () => {
    expect(
      pushText({
        kind: "plan-changed",
        date: "2026-12-05",
        shift: null,
        params: { assigned: ["RD5001"], released: [], source: "board" },
      }).title
    ).toBe("Pegangan unit kamu sekarang RD5001");
  });

  test("a unit taken away, and nothing given, says that", () => {
    expect(
      pushText({
        kind: "plan-changed",
        date: "2026-12-05",
        shift: null,
        params: { assigned: [], released: ["RD5001"], source: "reset" },
      }).title
    ).toBe("Kamu tidak lagi memegang RD5001");
  });

  test("the reminder says tomorrow, the unit, and that it is not final", () => {
    const text = pushText(
      {
        kind: "plan-reminder",
        date: "2026-12-06",
        shift: "day",
        params: { role: "holder", unit: "RD5001" },
      },
      EVENING
    );
    expect(text.title).toBe("Besok shift siang: rencana unit RD5001");
    expect(text.body).toContain("belum final");
  });

  test("a spare is told they are planned as one", () => {
    expect(
      pushText(
        {
          kind: "plan-reminder",
          date: "2026-12-06",
          shift: "night",
          params: { role: "spare", unit: null },
        },
        EVENING
      ).title
    ).toBe("Besok shift malam: rencana SPARE");
  });

  test("a reminder for further ahead names the date instead", () => {
    expect(
      pushText(
        {
          kind: "plan-reminder",
          date: "2026-12-08",
          shift: "day",
          params: { role: "spare", unit: null },
        },
        EVENING
      ).title
    ).toBe("Shift siang 8 Des: rencana SPARE");
  });
});

describe("the person's own papers", () => {
  test("a SIMPER running out says how soon and until when", () => {
    expect(
      pushText({
        kind: "simper-expiring",
        date: "2026-12-05",
        shift: null,
        params: { expires: "2026-12-12", days: 7 },
      })
    ).toEqual({
      title: "SIMPER kamu habis 7 hari lagi",
      body: "Berlaku sampai 12 Des 2026. Segera perpanjang.",
    });
  });

  test("a roster change lists each day, from and to", () => {
    expect(
      pushText({
        kind: "roster-changed",
        date: "2026-12-05",
        shift: null,
        params: {
          changes: [
            { date: "2026-12-06", from: "D", to: "OFF" },
            { date: "2026-12-07", from: null, to: "N" },
          ],
        },
      })
    ).toEqual({
      title: "Roster kamu diubah",
      body: "6 Des D → OFF · 7 Des → N",
    });
  });

  test("a day taken back to no code says so with a dash", () => {
    expect(
      pushText({
        kind: "roster-changed",
        date: "2026-12-05",
        shift: null,
        params: { changes: [{ date: "2026-12-06", from: "D", to: null }] },
      }).body
    ).toBe("6 Des D → –");
  });

  test("a long roster change is cut short rather than overflowing", () => {
    const changes = Array.from({ length: 6 }, (_, i) => ({
      date: `2026-12-${String(10 + i)}`,
      from: "D",
      to: "CR",
    }));
    expect(
      pushText({
        kind: "roster-changed",
        date: "2026-12-05",
        shift: null,
        params: { changes },
      }).body
    ).toBe("10 Des D → CR · 11 Des D → CR · 12 Des D → CR · +3 hari lagi");
  });
});

describe("the muster", () => {
  test("the first finger opening names the shift", () => {
    expect(
      pushText({
        kind: "finger-open",
        date: "2026-12-06",
        shift: "day",
        params: {},
      }).title
    ).toBe("Finger pertama shift siang sudah dibuka");
  });

  test("a built board says how full it is and which units are empty", () => {
    expect(
      pushText({
        kind: "board-built",
        date: "2026-12-06",
        shift: "day",
        params: {
          crewed: 42,
          units: 45,
          spares: 5,
          uncrewed: ["RD1", "RD2", "RD3"],
        },
      })
    ).toEqual({
      title: "Papan shift siang dibuat: 42/45 unit terisi",
      body: "3 kosong: RD1, RD2, RD3",
    });
  });

  test("a full board says so", () => {
    expect(
      pushText({
        kind: "board-built",
        date: "2026-12-06",
        shift: "day",
        params: { crewed: 45, units: 45, spares: 5, uncrewed: [] },
      }).body
    ).toBe("Semua unit terisi.");
  });

  test("a failed board names a reason from the closed list, never an error", () => {
    expect(
      pushText({
        kind: "board-failed",
        date: "2026-12-06",
        shift: "night",
        params: { reason: "no-finger-deadline" },
      })
    ).toEqual({
      title: "Papan shift malam GAGAL dibuat",
      body: "Timeline tanpa batas finger-in. Periksa menu Timeline.",
    });
  });
});
