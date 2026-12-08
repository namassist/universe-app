/**
 * The words on the lock screen, for every kind of a person's notice
 * (docs/prd.md, Mobile app → Notifications on the phone). Worded by the owner
 * on 2026-12-05: the board is "final validasi", and the plan points at the
 * ticket, which only the FTW and finger gates give.
 *
 *   bun test src/modules/notice/test/push-text.test.ts
 */

import { describe, expect, test } from "bun:test";

import { pushText } from "../push-text";

/** 19:00 on 5 December, the evening a plan reminder goes out. */
const EVENING = new Date("2026-12-05T19:00:00");
/** 05:30 on 6 December, the morning the day shift's seat is told. */
const MORNING = new Date("2026-12-06T05:30:00");

const TICKET =
  "Hasil akhirnya lihat di tiket unit, setelah kamu lolos FTW dan finger in.";

describe("the seat", () => {
  test("names the unit for today, with the shift, area and bus", () => {
    expect(
      pushText(
        {
          kind: "seat-assigned",
          date: "2026-12-06",
          shift: "day",
          params: { unit: "RD5001", area: "PIT 1", bus: "UDBU03", fleet: null },
        },
        MORNING
      )
    ).toEqual({
      title: "Hari ini kamu ditempatkan pada unit RD5001",
      body: "Shift siang 6 Des · Area PIT 1 · Bus UDBU03",
    });
  });

  test("says tomorrow for a shift tomorrow, and no day word further off", () => {
    const seat = (date: string) =>
      pushText(
        {
          kind: "seat-assigned",
          date,
          shift: "night",
          params: { unit: "RD5001", area: null, bus: null, fleet: null },
        },
        EVENING
      ).title;
    expect(seat("2026-12-06")).toBe("Besok kamu ditempatkan pada unit RD5001");
    expect(seat("2026-12-09")).toBe("Kamu ditempatkan pada unit RD5001");
  });

  test("missing details are left out, not printed as null", () => {
    expect(
      pushText(
        {
          kind: "seat-assigned",
          date: "2026-12-06",
          shift: "night",
          params: { unit: "RD5001", area: null, bus: null, fleet: null },
        },
        MORNING
      ).body
    ).toBe("Shift malam 6 Des");
  });

  test("a seat taken away names the unit and the shift", () => {
    expect(
      pushText({
        kind: "seat-removed",
        date: "2026-12-06",
        shift: "day",
        params: { unit: "RD5001" },
      })
    ).toEqual({
      title: "Penempatan unit kamu berubah",
      body: "Kamu tidak lagi ditempatkan di unit RD5001 untuk shift siang 6 Des. Buka aplikasi untuk melihat detailnya.",
    });
  });
});

describe("the PLAN", () => {
  test("a unit given says which, who changed it, and where the result is", () => {
    expect(
      pushText({
        kind: "plan-changed",
        date: "2026-12-05",
        shift: null,
        params: { assigned: ["RD5001"], released: [], source: "board" },
      })
    ).toEqual({
      title: "Kamu sekarang jadi pegangan unit RD5001",
      body: `Rencana pegangan unit diubah oleh admin. ${TICKET}`,
    });
  });

  test("a unit taken away, and nothing given, says that", () => {
    expect(
      pushText({
        kind: "plan-changed",
        date: "2026-12-05",
        shift: null,
        params: { assigned: [], released: ["RD5001"], source: "reset" },
      })
    ).toEqual({
      title: "Kamu bukan lagi pegangan unit RD5001",
      body: `Rencana pegangan unit diubah oleh admin. ${TICKET}`,
    });
  });

  test("the reminder says tomorrow, the unit, and that it is not final", () => {
    expect(
      pushText(
        {
          kind: "plan-reminder",
          date: "2026-12-06",
          shift: "day",
          params: { role: "holder", unit: "RD5001" },
        },
        EVENING
      )
    ).toEqual({
      title: "Besok shift siang, kamu direncanakan jadi pegangan unit RD5001",
      body: `Masih rencana, belum final. ${TICKET}`,
    });
  });

  test("a spare is told they are planned as one, today", () => {
    expect(
      pushText(
        {
          kind: "plan-reminder",
          date: "2026-12-05",
          shift: "night",
          params: { role: "spare", unit: null },
        },
        new Date("2026-12-05T07:00:00")
      ).title
    ).toBe("Hari ini shift malam, kamu direncanakan jadi SPARE");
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
    ).toBe("Shift siang 8 Des, kamu direncanakan jadi SPARE");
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
      body: "Berlaku sampai 12 Des 2026. Segera urus perpanjangannya.",
    });
  });

  test("a SIMPER with one day left says tomorrow", () => {
    expect(
      pushText({
        kind: "simper-expiring",
        date: "2026-12-05",
        shift: null,
        params: { expires: "2026-12-06", days: 1 },
      }).title
    ).toBe("SIMPER kamu habis besok");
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
      title: "Roster kamu berubah",
      body: "6 Des: D jadi OFF · 7 Des: jadi N",
    });
  });

  test("a day taken back to no code says the code was removed", () => {
    expect(
      pushText({
        kind: "roster-changed",
        date: "2026-12-05",
        shift: null,
        params: { changes: [{ date: "2026-12-06", from: "D", to: null }] },
      }).body
    ).toBe("6 Des: D dihapus");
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
    ).toBe(
      "10 Des: D jadi CR · 11 Des: D jadi CR · 12 Des: D jadi CR · +3 hari lagi"
    );
  });
});

describe("the muster", () => {
  test("the first finger opening names the shift and asks for a finger", () => {
    expect(
      pushText({
        kind: "finger-open",
        date: "2026-12-06",
        shift: "day",
        params: {},
      })
    ).toEqual({
      title: "Finger in shift siang sudah dibuka",
      body: "Silakan finger in di booth. Shift siang, 6 Des.",
    });
  });

  test("a final validation says how full it is and which units are empty", () => {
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
      title: "Final validasi shift siang dibuat: 42/45 unit terisi",
      body: "3 kosong: RD1, RD2, RD3",
    });
  });

  test("a full final validation says so", () => {
    expect(
      pushText({
        kind: "board-built",
        date: "2026-12-06",
        shift: "day",
        params: { crewed: 45, units: 45, spares: 5, uncrewed: [] },
      }).body
    ).toBe("Semua unit terisi.");
  });

  test("a failed final validation names a reason from the closed list, never an error", () => {
    expect(
      pushText({
        kind: "board-failed",
        date: "2026-12-06",
        shift: "night",
        params: { reason: "no-finger-deadline" },
      })
    ).toEqual({
      title: "Final validasi shift malam gagal dibuat",
      body: "Batas finger in belum diatur di Timeline. Cek menu Timeline.",
    });
  });

  test("one with no shift does not claim one", () => {
    expect(
      pushText({
        kind: "board-failed",
        date: "2026-12-06",
        shift: null,
        params: { reason: "no-shift" },
      })
    ).toEqual({
      title: "Final validasi gagal dibuat",
      body: "Ada tahap di Timeline yang belum diberi shift. Cek menu Timeline.",
    });
  });
});

describe("the profile photo", () => {
  test("tells the person an admin approved their photo", () => {
    expect(
      pushText({
        kind: "photo-approved",
        date: "2026-12-07",
        shift: null,
        params: {},
      })
    ).toEqual({
      title: "Foto profil kamu disetujui",
      body: "Foto barumu sudah dipakai di profil dan kartu ID.",
    });
  });

  test("gives the admin's reason when a photo is rejected", () => {
    expect(
      pushText({
        kind: "photo-rejected",
        date: "2026-12-07",
        shift: null,
        params: { reason: "Belum memakai seragam" },
      })
    ).toEqual({
      title: "Foto profil kamu ditolak",
      body: "Belum memakai seragam. Unggah foto baru dari menu Profil.",
    });
  });

  test("still makes a sentence when the reason is missing", () => {
    const text = pushText({
      kind: "photo-rejected",
      date: "2026-12-07",
      shift: null,
      params: {} as { reason: string },
    });
    expect(text.body).not.toContain("undefined");
  });
});
