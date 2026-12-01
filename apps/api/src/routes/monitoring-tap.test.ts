/**
 * The raw tap monitor: what it counts, and where a day ends.
 *
 * Two things here are easy to get wrong and expensive when they are. A day
 * boundary that excludes 23:59 loses the end of a night muster. And a headline
 * counted over the page rather than the day makes the morning look quieter
 * every time somebody types in the search box — which is exactly when they are
 * trying to work out how busy it was.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/routes/monitoring-tap.test.ts
 */

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../auth/session";
import { db, schema } from "../db";
import { redis } from "../redis";
import { localDate } from "../scheduler";
import { atSiteMidnight } from "../site-clock.testing";
import { monitoringTapRoutes } from "./monitoring-tap";

const app = new Elysia().use(monitoringTapRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ TapMon ${uid()}`;
const IP = "10.77.77.7";
const DATE = "1999-04-04";

const made = {
  users: [] as string[],
  roles: [] as string[],
  machines: [] as string[],
};
let watcher = "";
let outsider = "";

async function account(granted: boolean) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-tapmon-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  if (granted)
    await db
      .insert(schema.rolePermissions)
      .values({ roleId: role!.id, menuSlug: "monitoring-tap", mode: "view" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-tapmon-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

const addTap = (nik: string, at: string) =>
  db
    .insert(schema.deviceTaps)
    .values({ ip: IP, nik, at, direction: "in", verified: 1 })
    .onConflictDoNothing();

const list = async (cookie: string, query = `date=${DATE}`) => {
  const response = await app.handle(
    new Request(`http://localhost/monitoring-tap?${query}`, {
      headers: { cookie },
    })
  );
  return { status: response.status, body: await response.json() };
};

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  watcher = await account(true);
  outsider = await account(false);
});

beforeEach(async () => {
  await db.delete(schema.deviceTaps).where(eq(schema.deviceTaps.ip, IP));
});

afterAll(async () => {
  await db.delete(schema.deviceTaps).where(eq(schema.deviceTaps.ip, IP));
  if (made.machines.length)
    await db
      .delete(schema.fingerprintMachines)
      .where(inArray(schema.fingerprintMachines.id, made.machines));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("where a day begins and ends", () => {
  test("the first and last second of it are both in", async () => {
    await addTap("111", `${DATE} 00:00:00`);
    await addTap("222", `${DATE} 23:59:59`);

    const { body } = await list(watcher);

    expect((body as { taps: number }).taps).toBe(2);
  });

  /* A tap keeps fractions of a second; the day ends at the next midnight,
     not at 23:59:59 sharp. */
  test("a tap within the last second is in, on the list and the headline", async () => {
    await addTap("223", `${DATE} 23:59:59.5`);

    const { body } = await list(watcher);
    const b = body as { taps: number; rows: { nik: string }[] };

    expect(b.taps).toBe(1);
    expect(b.rows.map((r) => r.nik)).toEqual(["223"]);
  });

  test("…and in the device view's count", async () => {
    const [machine] = await db
      .insert(schema.fingerprintMachines)
      .values({ name: `${tag} ${IP}`, ip: IP, active: true })
      .returning({ id: schema.fingerprintMachines.id });
    try {
      await addTap("224", `${DATE} 23:59:59.5`);

      const response = await app.handle(
        new Request(`http://localhost/monitoring-tap/devices?date=${DATE}`, {
          headers: { cookie: watcher },
        })
      );
      const body = (await response.json()) as {
        rows: { ip: string; taps: number }[];
      };

      expect(body.rows.find((r) => r.ip === IP)?.taps).toBe(1);
    } finally {
      /* The search tests below expect this address to name no machine. */
      await db
        .delete(schema.fingerprintMachines)
        .where(eq(schema.fingerprintMachines.id, machine!.id));
    }
  });

  test("the next day's first second is not", async () => {
    await addTap("333", "1999-04-05 00:00:00");

    const { body } = await list(watcher);

    expect((body as { taps: number }).taps).toBe(0);
  });
});

describe("what the headline counts", () => {
  /* Counted over the day, not the page. A search narrows the rows a person is
     reading; it must not appear to change how busy the morning was. */
  test("searching narrows the rows but not the totals", async () => {
    await addTap("444", `${DATE} 04:10:00`);
    await addTap("555", `${DATE} 04:11:00`);

    const all = await list(watcher);
    const found = await list(watcher, `date=${DATE}&q=444`);

    expect((all.body as { rows: unknown[] }).rows).toHaveLength(2);
    expect((found.body as { rows: unknown[] }).rows).toHaveLength(1);
    expect((found.body as { taps: number }).taps).toBe(2);
  });

  test("people and machines are counted distinctly", async () => {
    await addTap("666", `${DATE} 04:10:00`);
    await addTap("666", `${DATE} 04:12:00`);

    const { body } = await list(watcher);
    const b = body as { taps: number; people: number; machines: number };

    /* Two taps, one person, one machine — which is the duplicate this screen
       exists to make visible. */
    expect(b.taps).toBe(2);
    expect(b.people).toBe(1);
    expect(b.machines).toBe(1);
  });
});

describe("which day it means when none is given", () => {
  test("the site's local day, on the list, the devices and the export", () =>
    atSiteMidnight(async (now) => {
      const today = localDate(now);
      const get = (path: string) =>
        app.handle(
          new Request(`http://localhost/monitoring-tap${path}`, {
            headers: { cookie: watcher },
          })
        );

      const listed = (await (await get("")).json()) as { date: string };
      const devices = (await (await get("/devices")).json()) as {
        date: string;
      };
      const exported = await get("/export");

      expect(listed.date).toBe(today);
      expect(devices.date).toBe(today);
      expect(exported.headers.get("content-disposition")).toContain(
        `tap-${today}.xlsx`
      );
    }));
});

describe("a page at a time", () => {
  type Page = {
    taps: number;
    total: number;
    page: number;
    pageSize: number;
    rows: { nik: string }[];
  };

  /* A muster day holds thousands of taps; the API pages them rather than
     cutting the day at five hundred. */
  test("pages hold every tap once, newest first, and say how many", async () => {
    await addTap("81", `${DATE} 04:01:00`);
    await addTap("82", `${DATE} 04:02:00`);
    await addTap("83", `${DATE} 04:03:00`);

    const first = (await list(watcher, `date=${DATE}&pageSize=2&page=1`))
      .body as Page;
    const second = (await list(watcher, `date=${DATE}&pageSize=2&page=2`))
      .body as Page;

    expect(first.rows.map((r) => r.nik)).toEqual(["83", "82"]);
    expect(second.rows.map((r) => r.nik)).toEqual(["81"]);
    expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2, taps: 3 });
  });

  test("the total follows the filters; the headline does not", async () => {
    await addTap("84", `${DATE} 04:01:00`);
    await addTap("85", `${DATE} 04:02:00`);

    const body = (await list(watcher, `date=${DATE}&q=84`)).body as Page;

    expect(body.total).toBe(1);
    expect(body.taps).toBe(2);
  });

  test("the first page of 25 when nothing is said", async () => {
    const body = (await list(watcher)).body as Page;

    expect(body).toMatchObject({ page: 1, pageSize: 25 });
  });

  /* The export is the day as filtered, all of it: a workbook is read away
     from the screen, where there is no next page to turn to. */
  test("the export holds every tap, whatever page is on screen", async () => {
    await db.insert(schema.deviceTaps).values(
      Array.from({ length: 501 }, (_, i) => ({
        ip: IP,
        nik: `86${String(i).padStart(3, "0")}`,
        at: `${DATE} 07:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`,
        direction: "in" as const,
        verified: 1,
      }))
    );

    const response = await app.handle(
      new Request(
        `http://localhost/monitoring-tap/export?date=${DATE}&page=2&pageSize=10`,
        { headers: { cookie: watcher } }
      )
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await response.arrayBuffer());

    expect(wb.getWorksheet("tap")!.rowCount).toBe(502); // header + 501
  });
});

describe("what the search covers", () => {
  /* A muster morning has more taps than one page. The search is asked of the
     day, so somebody who tapped early is found however many came after. */
  test("finds a tap older than the newest page", async () => {
    await addTap("90000", `${DATE} 03:00:00`);
    await db.insert(schema.deviceTaps).values(
      Array.from({ length: 500 }, (_, i) => ({
        ip: IP,
        nik: `91${String(i).padStart(3, "0")}`,
        at: `${DATE} 05:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`,
        direction: "in" as const,
        verified: 1,
      }))
    );

    const { body } = await list(watcher, `date=${DATE}&q=90000`);
    const rows = (body as { rows: { nik: string }[] }).rows;

    expect(rows.map((r) => r.nik)).toEqual(["90000"]);
  });

  test("the export finds it too", async () => {
    await addTap("90000", `${DATE} 03:00:00`);
    await db.insert(schema.deviceTaps).values(
      Array.from({ length: 500 }, (_, i) => ({
        ip: IP,
        nik: `91${String(i).padStart(3, "0")}`,
        at: `${DATE} 06:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`,
        direction: "in" as const,
        verified: 1,
      }))
    );

    const response = await app.handle(
      new Request(
        `http://localhost/monitoring-tap/export?date=${DATE}&q=90000`,
        {
          headers: { cookie: watcher },
        }
      )
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await response.arrayBuffer());
    const sheet = wb.getWorksheet("tap")!;

    expect(sheet.rowCount).toBe(2); // the header and the one tap
    expect(String(sheet.getRow(2).getCell(1).value)).toBe("90000");
  });

  test("matches the machine's name, case-insensitive", async () => {
    const [machine] = await db
      .insert(schema.fingerprintMachines)
      .values({ name: `${tag} Pos Timur`, ip: IP, active: false })
      .returning({ id: schema.fingerprintMachines.id });
    made.machines.push(machine!.id);
    await addTap("92000", `${DATE} 04:00:00`);

    const { body } = await list(watcher, `date=${DATE}&q=pos timur`);

    expect((body as { rows: unknown[] }).rows).toHaveLength(1);
  });
});

describe("filtering the taps", () => {
  /*
   *       person        department  direction  machine
   * one   in register   A           in         IP
   * two   in register   B           out        IP
   * 93000 not in it     —           in         OTHER_IP
   */
  const OTHER_IP = "10.77.77.6";
  const fixture = {
    company: "",
    departments: [] as string[],
    position: "",
    employees: [] as string[],
  };
  const who = { one: "", two: "", oneName: "" };
  let deptA = "";

  const niks = async (extra: string) =>
    (
      (await list(watcher, `date=${DATE}${extra}`)).body as {
        rows: { nik: string }[];
      }
    ).rows
      .map((r) => r.nik)
      .sort();

  beforeAll(async () => {
    const [company] = await db
      .insert(schema.companies)
      .values({ name: tag, code: `ZZTM${uid()}` })
      .returning({ id: schema.companies.id });
    fixture.company = company!.id;
    for (const key of ["A", "B"]) {
      const [row] = await db
        .insert(schema.departments)
        .values({ name: `${tag} ${key}`, companyId: company!.id })
        .returning({ id: schema.departments.id });
      fixture.departments.push(row!.id);
    }
    deptA = fixture.departments[0]!;
    const [position] = await db
      .insert(schema.positions)
      .values({ name: tag, departmentId: deptA })
      .returning({ id: schema.positions.id });
    fixture.position = position!.id;
    for (const [key, departmentId] of [
      ["one", fixture.departments[0]!],
      ["two", fixture.departments[1]!],
    ] as const) {
      const nik = `ZZTM${key}${uid()}`;
      const [row] = await db
        .insert(schema.employees)
        .values({
          nik,
          name: `${tag} ${key}`,
          companyId: company!.id,
          positionId: position!.id,
          departmentId,
        })
        .returning({ id: schema.employees.id });
      fixture.employees.push(row!.id);
      who[key] = nik;
    }
    who.oneName = `${tag} one`;
  });

  /* After the outer `beforeEach`, which empties IP. */
  beforeEach(async () => {
    await db
      .delete(schema.deviceTaps)
      .where(eq(schema.deviceTaps.ip, OTHER_IP));
    await db.insert(schema.deviceTaps).values([
      {
        ip: IP,
        nik: who.one,
        at: `${DATE} 04:00:00`,
        direction: "in",
        verified: 1,
      },
      {
        ip: IP,
        nik: who.two,
        at: `${DATE} 04:01:00`,
        direction: "out",
        verified: 1,
      },
      {
        ip: OTHER_IP,
        nik: "93000",
        at: `${DATE} 04:02:00`,
        direction: "in",
        verified: 1,
      },
    ]);
  });

  afterAll(async () => {
    await db
      .delete(schema.deviceTaps)
      .where(eq(schema.deviceTaps.ip, OTHER_IP));
    await db.delete(schema.deviceTaps).where(eq(schema.deviceTaps.ip, IP));
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, fixture.employees));
    await db
      .delete(schema.positions)
      .where(eq(schema.positions.id, fixture.position));
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, fixture.departments));
    await db
      .delete(schema.companies)
      .where(eq(schema.companies.id, fixture.company));
  });

  test("the department, with a NIK the register does not know as empty", async () => {
    expect(await niks(`&departmentId=${deptA}`)).toEqual([who.one]);
    expect(await niks(`&departmentIdNot=${deptA}`)).toEqual(
      [who.two, "93000"].sort()
    );
    expect(await niks("&departmentEmpty=true")).toEqual(["93000"]);
  });

  test("the direction", async () => {
    expect(await niks("&direction=out")).toEqual([who.two]);
  });

  test("the machine, by its address", async () => {
    expect(await niks(`&ip=${OTHER_IP}`)).toEqual(["93000"]);
    expect(await niks(`&ipNot=${OTHER_IP}`)).toEqual([who.one, who.two].sort());
  });

  test("an address that is not one is a 422", async () => {
    /* Read the status only: this refusal's body is not JSON. */
    const response = await app.handle(
      new Request(`http://localhost/monitoring-tap?date=${DATE}&ip=mesin`, {
        headers: { cookie: watcher },
      })
    );
    expect(response.status).toBe(422);
  });

  test("does not contain drops a match on the name", async () => {
    expect(
      await niks(
        `&q=${encodeURIComponent(tag)}&qNot=${encodeURIComponent(who.oneName)}`
      )
    ).toEqual([who.two]);
  });

  test("the headline still counts the whole day", async () => {
    const { body } = await list(watcher, `date=${DATE}&ip=${OTHER_IP}`);
    expect((body as { taps: number }).taps).toBe(3);
  });

  test("the export answers with the same rows", async () => {
    const response = await app.handle(
      new Request(
        `http://localhost/monitoring-tap/export?date=${DATE}&departmentEmpty=true`,
        { headers: { cookie: watcher } }
      )
    );
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await response.arrayBuffer());
    const sheet = wb.getWorksheet("tap")!;

    expect(sheet.rowCount).toBe(2);
    expect(String(sheet.getRow(2).getCell(1).value)).toBe("93000");
  });
});

describe("which machines the device view lists", () => {
  const addMachine = async (ip: string, active: boolean) => {
    const [row] = await db
      .insert(schema.fingerprintMachines)
      .values({ name: `${tag} ${ip}`, ip, active })
      .returning({ id: schema.fingerprintMachines.id });
    made.machines.push(row!.id);
  };

  /* A machine switched off is ignored entirely — not probed, not pulled, not
     listened to — so listing it here would only show a machine nobody reads. */
  test("an inactive machine is left out, and an active one is in", async () => {
    await addMachine("10.77.77.8", true);
    await addMachine("10.77.77.9", false);

    const response = await app.handle(
      new Request(`http://localhost/monitoring-tap/devices?date=${DATE}`, {
        headers: { cookie: watcher },
      })
    );
    const body = (await response.json()) as {
      rows: { ip: string }[];
      silent: number;
    };
    const ips = body.rows.map((r) => r.ip);

    expect(response.status).toBe(200);
    expect(ips).toContain("10.77.77.8");
    expect(ips).not.toContain("10.77.77.9");
    /* Every active machine counts toward answering/silent now. */
    expect(body.silent).toBeGreaterThanOrEqual(1);
  });
});

describe("who may look", () => {
  test("an account without the menu is refused", async () => {
    expect((await list(outsider)).status).toBe(403);
  });
});
