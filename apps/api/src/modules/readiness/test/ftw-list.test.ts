/**
 * The Monitoring FTW list through its HTTP seam (spec #166, ticket #169):
 * readings and unfiled FTWs paged by the database, the strip, the register's
 * people columns, Shift, Tanggal, the export and the scope. Every date is an
 * explicit `on`/`between`, so none of it depends on the clock.
 *
 *   bun --env-file=.env test src/modules/readiness/test/ftw-list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";
import ExcelJS from "exceljs";
import type { Scope } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { fitToWorkSyncRoutes } from "../ingest-sync";

const app = new Elysia().use(fitToWorkSyncRoutes);

const DAY = "1998-03-10";
const YESTERDAY = "1998-03-09";
const TWO_DAYS_AGO = "1998-03-08";
const MONTH = "1998-03-01";

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji FTW ${uid()}`;

const N = {
  alfa: "99080001",
  bravo: "99080002",
  charlie: "99080003",
  delta: "99080004",
  echo: "99080005",
  foxtrot: "99080006",
  golf: "99080007",
  hotel: "99080008",
  zulu: "99080009",
  admin: "99080010",
};
const ALL = Object.values(N);
/** Department A holds these; the dept-scoped caller reads only them. */
const DEPT_A = [N.alfa, N.bravo, N.echo, N.golf];

const made = {
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  mess: [] as string[],
  employees: [] as string[],
  documents: [] as string[],
  users: [] as string[],
  roles: [] as string[],
  masters: [] as {
    table: "unitClasses" | "unitTypes" | "unitModels" | "unitBrands";
    id: string;
  }[],
  simperCode: "",
  unit: "",
};

const callers = new Map<string, Promise<string>>();
function caller(scope: Scope, nik: string | null, menu = "fit-to-work") {
  const key = `${scope}|${nik}|${menu}`;
  if (!callers.has(key)) callers.set(key, makeCaller(scope, nik, menu));
  return callers.get(key)!;
}
async function makeCaller(scope: Scope, nik: string | null, menu: string) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-ftw-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values({
    roleId: role!.id,
    menuSlug: menu as "fit-to-work",
    mode: "view",
  });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      nik,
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

const get = (path: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );

type Row = {
  nik: string;
  date: string;
  name: string;
  company: string | null;
  department: string | null;
  position: string | null;
  mess: string | null;
  sentAt: string | null;
  late: boolean;
  rosterShift: string | null;
  rosterCode: string | null;
  employeeStatus: string | null;
  sleepCategory: string | null;
  strip: string[];
};
type Page = {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  lastSyncedAt: string | null;
  totalAllHalves?: number;
};

const ON_DAY = `date=on.${DAY}&shift=all`;
async function list(query: string, cookie?: string): Promise<Page> {
  const res = await get(`/fit-to-work/?${query}`, cookie ?? (await manpower()));
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}
const manpower = () => caller("all", null);
const niks = (page: Page) => page.rows.map((r) => r.nik);
const rowOf = (page: Page, nik: string) =>
  page.rows.find((r) => r.nik === nik)!;

async function workbookRows(path: string, cookie: string) {
  const res = await get(path, cookie);
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await res.arrayBuffer());
  const sheet = wb.worksheets[0]!;
  const header = (sheet.getRow(1).values as unknown[]).slice(1).map(String);
  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, i) => {
    if (i === 1) return;
    const values = (row.values as unknown[]).slice(1);
    rows.push(
      Object.fromEntries(header.map((h, j) => [h, String(values[j] ?? "")]))
    );
  });
  return { rows, disposition: res.headers.get("content-disposition") ?? "" };
}

beforeAll(async () => {
  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZF${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const departments = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} A`, companyId: company!.id },
      { name: `${tag} B`, companyId: company!.id },
    ])
    .returning({ id: schema.departments.id });
  made.departments.push(...departments.map((d) => d.id));
  const positions = await db
    .insert(schema.positions)
    .values([
      {
        name: `${tag} Operator A`,
        departmentId: departments[0]!.id,
        fleetAllocation: true,
      },
      {
        name: `${tag} Operator B`,
        departmentId: departments[1]!.id,
        fleetAllocation: true,
      },
      {
        name: `${tag} Staf A`,
        departmentId: departments[0]!.id,
        fleetAllocation: false,
      },
    ])
    .returning({ id: schema.positions.id });
  made.positions.push(...positions.map((p) => p.id));
  const [mess] = await db
    .insert(schema.mess)
    .values({ name: `${tag} Mess 7` })
    .returning({ id: schema.mess.id });
  made.mess.push(mess!.id);

  const place = (dept: 0 | 1, pos: 0 | 1 | 2) => ({
    companyId: company!.id,
    departmentId: departments[dept]!.id,
    positionId: positions[pos]!.id,
  });
  type Status = "aktif" | "standby" | "nonaktif";
  const people: [string, string, 0 | 1, 0 | 1 | 2, Status?][] = [
    [N.alfa, "Alfa", 0, 0],
    [N.bravo, "Bravo", 0, 0, "standby"],
    [N.charlie, "Charlie", 1, 1, "standby"], // held for induction
    [N.delta, "Delta", 1, 1, "nonaktif"],
    [N.echo, "Echo", 0, 0],
    [N.foxtrot, "Foxtrot", 1, 1],
    [N.golf, "Golf", 0, 2],
    [N.hotel, "Hotel", 1, 1],
    [N.admin, "Admin", 0, 0],
  ];
  const employees = await db
    .insert(schema.employees)
    .values(
      people.map(([nik, name, dept, pos, status]) => ({
        nik,
        name: `${tag} ${name}`,
        status: status ?? ("aktif" as const),
        messId: nik === N.alfa ? mess!.id : null,
        ...place(dept, pos),
      }))
    )
    .returning({ id: schema.employees.id, nik: schema.employees.nik });
  made.employees.push(...employees.map((e) => e.id));
  const idOf = (nik: string) => employees.find((e) => e.nik === nik)!.id;
  await db
    .insert(schema.inductionHolds)
    .values({ employeeId: idOf(N.charlie), date: DAY });

  /* Obliged: a SIMPER code that an FTW unit wants (`ftw-obliged.ts`). */
  const master = async (
    table: "unitClasses" | "unitTypes" | "unitModels" | "unitBrands"
  ) => {
    const [row] = await db
      .insert(schema[table])
      .values({ name: `${tag} ${table}` })
      .returning({ id: schema[table].id });
    made.masters.push({ table, id: row!.id });
    return row!.id;
  };
  const [code] = await db
    .insert(schema.simperCodes)
    .values({ name: `${tag} A2B` })
    .returning({ id: schema.simperCodes.id });
  made.simperCode = code!.id;
  const [unit] = await db
    .insert(schema.units)
    .values({
      code: `ZZF-${uid()}`,
      classId: await master("unitClasses"),
      typeId: await master("unitTypes"),
      modelId: await master("unitModels"),
      brandId: await master("unitBrands"),
      simperCodeId: code!.id,
      ftw: true,
    })
    .returning({ id: schema.units.id });
  made.unit = unit!.id;
  await db
    .insert(schema.employeeSkills)
    .values(
      employees.map((e) => ({ employeeId: e.id, simperCodeId: code!.id }))
    );

  const documents = await db
    .insert(schema.rosterDocuments)
    .values(
      departments.map((d) => ({
        departmentId: d.id,
        month: MONTH,
        fileName: `${tag}.xlsx`,
      }))
    )
    .returning({ id: schema.rosterDocuments.id });
  made.documents.push(...documents.map((d) => d.id));
  const rostered = (nik: string, date: string, code: "D" | "N" | "OBC") => ({
    documentId: documents[DEPT_A.includes(nik) || nik === N.admin ? 0 : 1]!.id,
    employeeId: idOf(nik),
    date,
    code,
  });
  await db.insert(schema.rosterDays).values([
    rostered(N.alfa, DAY, "D"),
    rostered(N.bravo, DAY, "D"),
    rostered(N.charlie, DAY, "D"),
    rostered(N.delta, DAY, "D"),
    rostered(N.echo, DAY, "D"), // unfiled
    rostered(N.echo, TWO_DAYS_AGO, "D"), // unfiled on an earlier day
    rostered(N.foxtrot, DAY, "N"), // unfiled, night
    rostered(N.golf, DAY, "D"), // not obliged: never unfiled
    rostered(N.hotel, DAY, "OBC"), // filed late: not unfiled; another code
  ]);

  const reading = (
    nik: string,
    name: string,
    sentAt: string | null,
    category: string,
    extra: Partial<typeof schema.ftwReadings.$inferInsert> = {}
  ) => ({
    nik,
    date: sentAt?.slice(0, 10) ?? DAY,
    name,
    sleepMinutes: category.startsWith("Dapat") ? 420 : 200,
    sleepCategory: category,
    ftwDecision: "FTW aman",
    sentAt,
    ...extra,
  });
  await db.insert(schema.ftwReadings).values([
    reading(N.alfa, "SAVERA ALFA", `${DAY} 04:00:00`, "Tidak Boleh Bekerja", {
      company: "savera co",
      department: "savera dept",
      position: "savera pos",
      mess: "savera mess",
    }),
    reading(N.bravo, "Bravo", `${DAY} 06:30:00`, "Istirahat 30 Menit"),
    reading(N.charlie, "Charlie", `${DAY} 03:00:00`, "Dapat Bekerja"),
    reading(N.delta, "Delta", `${DAY} 14:00:00`, "Dapat Bekerja"),
    reading(N.hotel, "Hotel", `${DAY} 07:00:00`, "Dapat Bekerja"),
    reading(N.zulu, "Zulu Savera", `${DAY} 02:00:00`, "Dapat Bekerja", {
      company: "Savera PT",
      department: "Savera Dept",
      position: "Savera Pos",
      mess: "Savera Mess",
    }),
    // The strip: Alfa filed fit the day before.
    reading(N.alfa, "SAVERA ALFA", `${YESTERDAY} 04:00:00`, "Dapat Bekerja"),
  ]);
});

afterAll(async () => {
  await db
    .delete(schema.ftwReadings)
    .where(inArray(schema.ftwReadings.nik, ALL));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.documents.length)
    await db
      .delete(schema.rosterDocuments)
      .where(inArray(schema.rosterDocuments.id, made.documents));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.unit)
    await db.delete(schema.units).where(inArray(schema.units.id, [made.unit]));
  if (made.simperCode)
    await db
      .delete(schema.simperCodes)
      .where(inArray(schema.simperCodes.id, [made.simperCode]));
  for (const { table, id } of made.masters)
    await db.delete(schema[table]).where(inArray(schema[table].id, [id]));
  if (made.mess.length)
    await db.delete(schema.mess).where(inArray(schema.mess.id, made.mess));
  if (made.positions.length)
    await db
      .delete(schema.positions)
      .where(inArray(schema.positions.id, made.positions));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.companies.length)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, made.companies));
});

describe("the paging contract", () => {
  test("answers a page with its total, and no unbounded mode", async () => {
    const page = await list(`${ON_DAY}&pageSize=3`);
    expect(page.rows).toHaveLength(3);
    expect(page.total).toBe(8);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(3);
    expect(
      typeof page.lastSyncedAt === "string" || page.lastSyncedAt === null
    ).toBe(true);
    expect(page.totalAllHalves).toBeUndefined();

    const second = await list(`${ON_DAY}&pageSize=3&page=2`);
    expect(niks(second)).not.toContain(niks(page)[0]!);
    expect(second.rows).toHaveLength(3);

    const bare = await list(ON_DAY);
    expect(bare.pageSize).toBe(10);
  });

  test("a page past the end is empty with the true total", async () => {
    const page = await list(`${ON_DAY}&pageSize=5&page=9`);
    expect(page.rows).toEqual([]);
    expect(page.total).toBe(8);
    expect(page.totalAllHalves).toBeUndefined();
  });
});

describe("column sort", () => {
  const sorted = (sort: string, extra = ON_DAY) =>
    list(`${extra}&sort=${sort}`);

  test("Tidur sorts shortest first, then longest first; name breaks every tie", async () => {
    // 420 minutes: Zulu (not in the register, savera's name), then the
    // register's Charlie, Delta, Hotel; 200 minutes: Alfa, Bravo; unfiled last.
    const asc = [N.alfa, N.bravo, N.zulu, N.charlie, N.delta, N.hotel];
    const desc = [N.zulu, N.charlie, N.delta, N.hotel, N.alfa, N.bravo];
    const unfiled = [N.echo, N.foxtrot];
    expect(niks(await sorted("sleep.asc"))).toEqual([...asc, ...unfiled]);
    expect(niks(await sorted("sleep.desc"))).toEqual([...desc, ...unfiled]);
  });

  test("Tanggal sorts the latest day first, or the earliest", async () => {
    const range = `date=between.${YESTERDAY},${DAY}&shift=all`;
    const onDay = [
      N.zulu,
      N.alfa,
      N.bravo,
      N.charlie,
      N.delta,
      N.echo,
      N.foxtrot,
      N.hotel,
    ];
    const desc = await sorted("date.desc", range);
    expect(niks(desc)).toEqual([...onDay, N.alfa]);
    expect(desc.rows.at(-1)!.date).toBe(YESTERDAY);
    const asc = await sorted("date.asc", range);
    expect(niks(asc)).toEqual([N.alfa, ...onDay]);
    expect(asc.rows[0]!.date).toBe(YESTERDAY);
  });

  test("Jam kirim sorts latest first or earliest; rows with no send time stay last both ways", async () => {
    const unsent = [N.echo, N.foxtrot];
    expect(niks(await sorted("sentAt.desc"))).toEqual([
      N.delta,
      N.hotel,
      N.bravo,
      N.alfa,
      N.charlie,
      N.zulu,
      ...unsent,
    ]);
    expect(niks(await sorted("sentAt.asc"))).toEqual([
      N.zulu,
      N.charlie,
      N.alfa,
      N.bravo,
      N.hotel,
      N.delta,
      ...unsent,
    ]);
  });

  test("a sort applies to the whole result, not the page", async () => {
    const all = niks(await sorted("sleep.asc"));
    const two = await sorted("sleep.asc&page=2&pageSize=3");
    expect(niks(two)).toEqual(all.slice(3, 6));
    expect(two.total).toBe(8);
  });

  test("a malformed sort falls back to the default order", async () => {
    const byDefault = niks(await list(ON_DAY));
    for (const bad of [
      "bogus.asc",
      "sleep.sideways",
      "sleep",
      "sleep.",
      ".asc",
      "sleep.asc.desc",
      "SLEEP.ASC",
      "",
    ])
      expect(niks(await sorted(bad))).toEqual(byDefault);
  });

  test("the export follows the sort", async () => {
    const cookie = await manpower();
    const page = await list(`${ON_DAY}&sort=sentAt.asc`, cookie);
    const { rows } = await workbookRows(
      `/fit-to-work/export?${ON_DAY}&sort=sentAt.asc`,
      cookie
    );
    expect(rows.map((r) => r.nik)).toEqual(niks(page));
    expect(niks(page)[0]).toBe(N.zulu);
  });
});

describe("readings and unfiled FTWs together", () => {
  test("the default order is colour, newest upload, then those who have not filed", async () => {
    const page = await list(ON_DAY);
    expect(niks(page)).toEqual([
      N.alfa, // Tidak Boleh Bekerja
      N.bravo, // Istirahat
      N.delta, // Dapat Bekerja, 14:00
      N.hotel, // 07:00
      N.charlie, // 03:00
      N.zulu, // 02:00
      N.echo, // unfiled, by name
      N.foxtrot,
    ]);
  });

  test("an obliged person rostered D or N with no reading appears once as unfiled", async () => {
    const page = await list(ON_DAY);
    const echo = page.rows.filter((r) => r.nik === N.echo);
    expect(echo).toHaveLength(1);
    expect(echo[0]).toMatchObject({
      sentAt: null,
      sleepCategory: null,
      late: false,
      rosterCode: "D",
      rosterShift: "day",
      date: DAY,
    });
    expect(rowOf(page, N.foxtrot)).toMatchObject({
      rosterCode: "N",
      rosterShift: "night",
    });
  });

  test("a person who is not obliged never appears as unfiled", async () => {
    expect(niks(await list(ON_DAY))).not.toContain(N.golf);
  });

  test("a late reading is late, not unfiled", async () => {
    const page = await list(ON_DAY);
    const hotel = page.rows.filter((r) => r.nik === N.hotel);
    expect(hotel).toHaveLength(1);
    expect(hotel[0]).toMatchObject({ late: true, rosterShift: null });
    expect(rowOf(page, N.bravo).late).toBe(true);
    expect(rowOf(page, N.alfa).late).toBe(false);
    expect(rowOf(page, N.delta).late).toBe(false);
  });

  test("a range holds each day's readings and unfiled people", async () => {
    const page = await list(`date=between.${TWO_DAYS_AGO},${DAY}&shift=all`);
    // Echo is unfiled on two days; Alfa also filed the day before.
    expect(
      page.rows
        .filter((r) => r.nik === N.echo)
        .map((r) => r.date)
        .sort()
    ).toEqual([TWO_DAYS_AGO, DAY]);
    expect(page.rows.filter((r) => r.nik === N.alfa)).toHaveLength(2);
    expect(page.total).toBe(10);
  });
});

describe("Shift", () => {
  test("by the send time, or by the roster's shift for an unfiled FTW", async () => {
    const one = await list(`date=on.${DAY}&shift=in.1`);
    expect(niks(one).sort()).toEqual(
      [N.alfa, N.bravo, N.charlie, N.echo, N.hotel, N.zulu].sort()
    );
    const two = await list(`date=on.${DAY}&shift=in.2`);
    expect(niks(two).sort()).toEqual([N.delta, N.foxtrot].sort());
  });

  test("shift=all covers both, and the bare default is the half the site is in", async () => {
    expect((await list(ON_DAY)).total).toBe(8);
    const bare = await list(`date=on.${DAY}`);
    const expected = new Date().getHours() < 12 ? 6 : 2;
    expect(bare.total).toBe(expected);
  });

  test("totalAllHalves only when the result is empty and Shift narrows it", async () => {
    const empty = await list(`date=on.${DAY}&shift=in.2&q=${N.alfa}`);
    expect(empty.rows).toEqual([]);
    expect(empty.totalAllHalves).toBe(1);

    expect(
      (await list(`date=on.${DAY}&shift=all&q=nobody-at-all`)).totalAllHalves
    ).toBeUndefined();
    expect(
      (await list(`date=on.${DAY}&shift=in.1&q=nobody-at-all`)).totalAllHalves
    ).toBe(0);
    expect(
      (await list(`date=on.${DAY}&shift=in.1&q=${N.alfa}`)).totalAllHalves
    ).toBeUndefined();
  });
});

describe("search and the register's people", () => {
  test("matches the name shown and the NIK", async () => {
    expect(niks(await list(`${ON_DAY}&q=Alfa`))).toEqual([N.alfa]);
    expect(niks(await list(`${ON_DAY}&q=${N.delta}`))).toEqual([N.delta]);
    // savera's own spelling is not the name shown.
    expect(niks(await list(`${ON_DAY}&q=SAVERA ALFA`))).toEqual([]);
    expect(niks(await list(`${ON_DAY}&q=${encodeURIComponent("%")}`))).toEqual(
      []
    );
  });

  test("company, department, position and mess come from the register", async () => {
    const alfa = rowOf(await list(ON_DAY), N.alfa);
    expect(alfa).toMatchObject({
      name: `${tag} Alfa`,
      company: `${tag} PT`,
      department: `${tag} A`,
      position: `${tag} Operator A`,
      mess: `${tag} Mess 7`,
      employeeStatus: "aktif",
    });
  });

  test("a NIK the register does not hold keeps savera's text", async () => {
    expect(rowOf(await list(ON_DAY), N.zulu)).toMatchObject({
      name: "Zulu Savera",
      company: "Savera PT",
      department: "Savera Dept",
      position: "Savera Pos",
      mess: "Savera Mess",
      employeeStatus: null,
    });
  });
});

describe("the 7-day strip", () => {
  test("ok for Dapat Bekerja, bad for any other reading or an unfiled day, na for a gap", async () => {
    const page = await list(ON_DAY);
    // Days: DAY-6 … DAY. Alfa: fit the day before, Tidak today.
    expect(rowOf(page, N.alfa).strip).toEqual([
      "na",
      "na",
      "na",
      "na",
      "na",
      "ok",
      "bad",
    ]);
    // Echo: unfiled two days ago and today.
    expect(rowOf(page, N.echo).strip).toEqual([
      "na",
      "na",
      "na",
      "na",
      "bad",
      "na",
      "bad",
    ]);
    expect(rowOf(page, N.charlie).strip).toEqual([
      "na",
      "na",
      "na",
      "na",
      "na",
      "na",
      "ok",
    ]);
  });

  test("a row on an earlier day carries its own week", async () => {
    const page = await list(`date=on.${YESTERDAY}&shift=all`);
    expect(rowOf(page, N.alfa).strip).toEqual([
      "na",
      "na",
      "na",
      "na",
      "na",
      "na",
      "ok",
    ]);
  });
});

describe("Tanggal", () => {
  test("a reversed or over-62-day range is 422 invalid_range, on the list and the export", async () => {
    const cookie = await manpower();
    for (const path of ["/fit-to-work/", "/fit-to-work/export"]) {
      for (const range of [
        "between.1998-03-10,1998-03-01",
        "between.1998-01-01,1998-03-10",
      ]) {
        const res = await get(`${path}?date=${range}`, cookie);
        expect(res.status).toBe(422);
        expect(((await res.json()) as { code: string }).code).toBe(
          "invalid_range"
        );
      }
    }
    const ok = await get(
      "/fit-to-work/?date=between.1998-03-08,1998-03-10&shift=all",
      cookie
    );
    expect(ok.status).toBe(200);
  });

  test("a malformed value or all reads as today instead of failing", async () => {
    const cookie = await manpower();
    for (const date of ["nonsense", "all", "expired", "on.2026-02-30"]) {
      const res = await get(`/fit-to-work/?date=${date}&shift=all`, cookie);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Page;
      expect(niks(body).filter((n) => ALL.includes(n))).toEqual([]);
    }
  });
});

describe("the export", () => {
  test("holds the same rows in the same order as the unpaged list, with register columns", async () => {
    const cookie = await manpower();
    const page = await list(ON_DAY, cookie);
    const { rows, disposition } = await workbookRows(
      `/fit-to-work/export?${ON_DAY}`,
      cookie
    );
    expect(rows.map((r) => r.nik)).toEqual(niks(page));
    expect(disposition).toContain(`ftw-${DAY}.xlsx`);
    const alfa = rows.find((r) => r.nik === N.alfa)!;
    expect(alfa.nama).toBe(`${tag} Alfa`);
    expect(alfa.perusahaan).toBe(`${tag} PT`);
    expect(alfa.departemen).toBe(`${tag} A`);
    expect(alfa.jabatan).toBe(`${tag} Operator A`);
    expect(alfa.mess).toBe(`${tag} Mess 7`);
    expect(alfa.shift_upload).toBe("Shift 1");
    expect(rows.find((r) => r.nik === N.bravo)!.telat).toBe("YA");
  });

  test("follows the search and Shift, and names a range in its file", async () => {
    const cookie = await manpower();
    const one = await workbookRows(
      `/fit-to-work/export?date=on.${DAY}&shift=in.2`,
      cookie
    );
    expect(one.rows.map((r) => r.nik).sort()).toEqual(
      [N.delta, N.foxtrot].sort()
    );
    const q = await workbookRows(
      `/fit-to-work/export?${ON_DAY}&q=Charlie`,
      cookie
    );
    expect(q.rows.map((r) => r.nik)).toEqual([N.charlie]);
    const range = await workbookRows(
      `/fit-to-work/export?date=between.${TWO_DAYS_AGO},${DAY}&shift=all`,
      cookie
    );
    expect(range.disposition).toContain(`ftw-${TWO_DAYS_AGO}-sd-${DAY}.xlsx`);
  });
});

describe("grants and scope", () => {
  test("no session is 401, no grant is 403", async () => {
    expect((await get(`/fit-to-work/?${ON_DAY}`)).status).toBe(401);
    expect((await get(`/fit-to-work/export?${ON_DAY}`)).status).toBe(401);
    const other = await caller("all", null, "attendance");
    expect((await get(`/fit-to-work/?${ON_DAY}`, other)).status).toBe(403);
    expect((await get(`/fit-to-work/export?${ON_DAY}`, other)).status).toBe(
      403
    );
  });

  test("a department-scoped account is limited on the page, the total, the strip and the export", async () => {
    const admin = await caller("dept", N.admin);
    const page = await list(ON_DAY, admin);
    expect(niks(page).sort()).toEqual([N.alfa, N.bravo, N.echo].sort());
    expect(page.total).toBe(3);
    // The strip reads the same people only.
    expect(rowOf(page, N.alfa).strip).toEqual([
      "na",
      "na",
      "na",
      "na",
      "na",
      "ok",
      "bad",
    ]);
    const { rows } = await workbookRows(`/fit-to-work/export?${ON_DAY}`, admin);
    expect(rows.map((r) => r.nik).sort()).toEqual(
      [N.alfa, N.bravo, N.echo].sort()
    );
  });

  test("a self-scoped account reads only itself, filed or not", async () => {
    const me = await caller("self", N.echo);
    const page = await list(ON_DAY, me);
    expect(niks(page)).toEqual([N.echo]);
    expect(page.total).toBe(1);
    const nobody = await caller("self", null);
    expect((await list(ON_DAY, nobody)).rows).toEqual([]);
  });
});

describe("the remaining filters", () => {
  const dept = (i: 0 | 1) => made.departments[i]!;
  const pos = (i: 0 | 1 | 2) => made.positions[i]!;
  const on = (filter: string) => list(`${ON_DAY}&${filter}`);
  const sorted = (page: Page) => niks(page).sort();
  const these = (...n: string[]) => n.sort();

  test("Departemen and Jabatan: any of and none of, matched against the register", async () => {
    const a = await on(`department=in.${dept(0)}`);
    expect(sorted(a)).toEqual(these(N.alfa, N.bravo, N.echo));
    expect(a.total).toBe(3);
    // Zulu is not in the register, so no department holds her; none of keeps her.
    expect(sorted(await on(`department=notin.${dept(0)}`))).toEqual(
      these(N.charlie, N.delta, N.foxtrot, N.hotel, N.zulu)
    );
    expect(sorted(await on(`department=in.${dept(0)},${dept(1)}`))).toEqual(
      these(N.alfa, N.bravo, N.charlie, N.delta, N.echo, N.foxtrot, N.hotel)
    );
    expect(sorted(await on(`position=in.${pos(1)}`))).toEqual(
      these(N.charlie, N.delta, N.foxtrot, N.hotel)
    );
    expect(sorted(await on(`position=notin.${pos(1)}`))).toEqual(
      these(N.alfa, N.bravo, N.echo, N.zulu)
    );
  });

  test("Mess: a choice, empty and not empty by what the column shows", async () => {
    const mess = made.mess[0]!;
    expect(niks(await on(`mess=in.${mess}`))).toEqual([N.alfa]);
    expect((await on(`mess=notin.${mess}`)).total).toBe(7);
    // Zulu shows savera's mess text, so her column is not empty.
    expect(sorted(await on("mess=notempty"))).toEqual(these(N.alfa, N.zulu));
    const empty = await on("mess=empty");
    expect(empty.total).toBe(6);
    expect(niks(empty)).not.toContain(N.alfa);
    expect(niks(empty)).not.toContain(N.zulu);
  });

  test("Status karyawan: standby leaves out those held for induction", async () => {
    expect(sorted(await on("employeeStatus=in.aktif"))).toEqual(
      these(N.alfa, N.echo, N.foxtrot, N.hotel)
    );
    expect(niks(await on("employeeStatus=in.standby"))).toEqual([N.bravo]);
    expect(niks(await on("employeeStatus=in.induction"))).toEqual([N.charlie]);
    expect(niks(await on("employeeStatus=in.nonaktif"))).toEqual([N.delta]);
    expect(sorted(await on("employeeStatus=in.standby,induction"))).toEqual(
      these(N.bravo, N.charlie)
    );
    const notStandby = await on("employeeStatus=notin.standby");
    expect(niks(notStandby)).not.toContain(N.bravo);
    expect(niks(notStandby)).toContain(N.charlie);
    expect(notStandby.total).toBe(7);
  });

  test("Roster: D, N, any other code, and none", async () => {
    expect(sorted(await on("roster=in.D"))).toEqual(
      these(N.alfa, N.bravo, N.charlie, N.delta, N.echo)
    );
    expect(niks(await on("roster=in.N"))).toEqual([N.foxtrot]);
    expect(niks(await on("roster=in.other"))).toEqual([N.hotel]);
    expect(niks(await on("roster=empty"))).toEqual([N.zulu]);
    expect((await on("roster=notempty")).total).toBe(7);
    expect(sorted(await on("roster=in.D,N"))).toHaveLength(6);
    expect(sorted(await on("roster=notin.D"))).toEqual(
      these(N.foxtrot, N.hotel, N.zulu)
    );
  });

  test("Status: the verdict's colour group, readings and unfiled alike", async () => {
    expect(niks(await on("ftw=in.tidak"))).toEqual([N.alfa]);
    expect(niks(await on("ftw=in.istirahat"))).toEqual([N.bravo]);
    expect(sorted(await on("ftw=in.fit"))).toEqual(
      these(N.charlie, N.delta, N.hotel, N.zulu)
    );
    expect(sorted(await on("ftw=in.belum"))).toEqual(these(N.echo, N.foxtrot));
    expect(sorted(await on("ftw=in.tidak,istirahat"))).toEqual(
      these(N.alfa, N.bravo)
    );
    expect((await on("ftw=notin.belum")).total).toBe(6);
  });

  test("Jam kirim: an unfiled FTW is neither late nor on time", async () => {
    expect(sorted(await on("late=in.yes"))).toEqual(these(N.bravo, N.hotel));
    expect(sorted(await on("late=in.no"))).toEqual(
      these(N.alfa, N.charlie, N.delta, N.zulu)
    );
    const unfiled = await on("late=in.yes,no");
    expect(niks(unfiled)).not.toContain(N.echo);
    expect(niks(unfiled)).not.toContain(N.foxtrot);
    // None of "late" keeps the unfiled, who are not late.
    const notLate = await on("late=notin.yes");
    expect(niks(notLate)).toContain(N.echo);
    expect(niks(notLate)).not.toContain(N.bravo);
  });

  test("filters on different fields combine with AND, and the total follows", async () => {
    const both = await on(`department=in.${dept(0)}&ftw=in.belum`);
    expect(niks(both)).toEqual([N.echo]);
    expect(both.total).toBe(1);
    const three = await on(
      `department=in.${dept(0)}&ftw=in.fit,tidak&late=in.no`
    );
    expect(niks(three)).toEqual([N.alfa]);
    const withSearch = await list(
      `date=on.${DAY}&shift=in.1&roster=in.D&employeeStatus=in.aktif&q=Alfa`
    );
    expect(niks(withSearch)).toEqual([N.alfa]);
    expect((await on(`mess=empty&roster=in.N`)).total).toBe(1);
  });

  test("malformed or unknown values are ignored", async () => {
    for (const bad of [
      "department=in.not-an-id",
      "department=nonsense",
      "position=in.",
      "mess=in.nope",
      "employeeStatus=in.bogus",
      "roster=in.X",
      "ftw=empty",
      "late=in.maybe",
      "unknown=in.1",
    ])
      expect((await on(bad)).total).toBe(8);
    // One good value among bad ones still filters.
    expect(niks(await on("employeeStatus=in.bogus,nonaktif"))).toEqual([
      N.delta,
    ]);
  });

  test("the export holds exactly the filtered rows, in the list's order", async () => {
    const query = `${ON_DAY}&department=in.${dept(1)}&ftw=in.fit,belum`;
    const page = await list(query);
    const { rows } = await workbookRows(
      `/fit-to-work/export?${query}`,
      await manpower()
    );
    expect(page.total).toBe(4);
    expect(rows).toHaveLength(page.total);
    expect(rows.map((r) => r["nik"])).toEqual(niks(page));
  });

  test("a department-scoped account is still limited under a filter", async () => {
    const cookie = await caller("dept", N.admin);
    const own = await list(`${ON_DAY}&department=in.${dept(0)}`, cookie);
    expect(sorted(own)).toEqual(these(N.alfa, N.bravo, N.echo));
    const other = await list(`${ON_DAY}&department=in.${dept(1)}`, cookie);
    expect(other.rows).toEqual([]);
    expect(other.total).toBe(0);
    const { rows } = await workbookRows(
      `/fit-to-work/export?${ON_DAY}&department=in.${dept(1)}`,
      cookie
    );
    expect(rows).toEqual([]);
  });
});

describe("the catalogue choices of the filters", () => {
  test("Departemen, Jabatan and Mess open with fit-to-work view alone; others do not", async () => {
    const { MasterModule } = await import("../../master/index");
    const master = new Elysia().use(MasterModule);
    const cookie = await caller("all", null);
    const read = (kind: string) =>
      master.handle(
        new Request(`http://localhost/master/${kind}/options`, {
          headers: { cookie },
        })
      );
    for (const kind of ["departemen", "jabatan", "mess"])
      expect((await read(kind)).status).toBe(200);
    expect((await read("perusahaan")).status).toBe(403);
    expect((await read("kode-simper")).status).toBe(403);
  });
});
