/**
 * The Attendance list through its HTTP seam (spec #183, ticket #184): taps and
 * no-shows paged by the database in one query, the five statuses, search,
 * Roster, Mesin, `present`, the empty state's count, order and sort, the export
 * and the scope. Every date is an explicit `on`/`between`, so none of it
 * depends on the clock, except Roster's default, which is the desk shift.
 *
 *   bun --env-file=.env test src/modules/readiness/test/attendance-list.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";
import ExcelJS from "exceljs";
import { attendanceStatusOf, type Scope } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { deskShift } from "../../muster/service";
import { attendanceSyncRoutes } from "../ingest-sync";

const app = new Elysia().use(attendanceSyncRoutes);

const DAY = "1998-04-10";
const PREVIOUS = "1998-04-09";
const EMPTY_DAY = "1998-04-20";
const MONTH = "1998-04-01";
/** Two people with one name and one tap time: only the NIK tells them apart. */
const TWINS_DAY = "1998-04-12";

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Absen ${uid()}`;

const N = {
  alfa: "99090001", // D, on time, machine 1
  bravo: "99090002", // D, late, machine 2
  charlie: "99090003", // D, no reading: a no-show
  delta: "99090004", // OBC: a tap on an off-day code
  echo: "99090005", // no roster: a tap nobody can judge
  foxtrot: "99090006", // N, on time; also an AM tap that is not its arrival
  golf: "99090007", // N, only an AM tap: a no-show
  hotel: "99090008", // no roster, an OUT only: not a row
  india: "99090009", // no employee record at all
  juliet: "99090010", // N, late
  kilo: "99090012", // D the day before, no reading: a no-show
  lima: "99090013", // D, only a PM tap: a no-show
  admin: "99090011", // the dept caller's own record
  twinHigh: "99090021", // same name and tap time as twinLow, a higher NIK
  twinLow: "99090020",
};
const ALL = Object.values(N);
/** Department A; the dept-scoped caller reads only these. */
const DEPT_A = [N.alfa, N.bravo, N.charlie, N.echo, N.hotel, N.juliet, N.kilo];

const IP_1 = "10.250.9.1";
const IP_2 = "10.250.9.2";
const IP_UNREGISTERED = "10.250.9.77";

const made = {
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  employees: [] as string[],
  documents: [] as string[],
  machines: [] as string[],
  users: [] as string[],
  roles: [] as string[],
};
let machine1 = "";
let machine2 = "";
const ids = { deptA: "", deptB: "", posA: "", posB: "", company: "" };

const callers = new Map<string, Promise<string>>();
function caller(scope: Scope, nik: string | null, menu = "attendance") {
  const key = `${scope}|${nik}|${menu}`;
  if (!callers.has(key)) callers.set(key, makeCaller(scope, nik, menu));
  return callers.get(key)!;
}
async function makeCaller(scope: Scope, nik: string | null, menu: string) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-abs-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values({
    roleId: role!.id,
    menuSlug: menu as "attendance",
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
const manpower = () => caller("all", null);

const get = (path: string, cookie?: string, method = "GET") =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: cookie ? { cookie } : {},
    })
  );

type Row = {
  nik: string;
  date: string;
  name: string | null;
  department: string | null;
  position: string | null;
  company: string | null;
  rosterCode: string | null;
  firstInAt: string | null;
  firstInIp: string | null;
  firstInMachine: string | null;
  late: boolean | null;
  status: string;
};
type Page = {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  present: number;
  lastSyncedAt: string | null;
  deskShift: string;
  totalAllShifts?: number;
};

/** The day, every shift, unless the query says otherwise. */
async function list(query: string, cookie?: string): Promise<Page> {
  const res = await get(`/attendance/?${query}`, cookie ?? (await manpower()));
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
}
const on = (extra = "", day = DAY) =>
  list(`date=on.${day}&roster=all${extra ? `&${extra}` : ""}&pageSize=25`);
const niks = (page: Page) => page.rows.map((r) => r.nik);
const these = (...list: string[]) => [...list].sort();
const sorted = (page: Page) => niks(page).sort();
const rowOf = (page: Page, nik: string) =>
  page.rows.find((r) => r.nik === nik)!;

async function workbook(path: string, cookie: string) {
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
    .values({ name: `${tag} PT`, code: `ZA${uid().slice(0, 4)}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  ids.company = company!.id;
  const departments = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} A`, companyId: company!.id },
      { name: `${tag} B`, companyId: company!.id },
    ])
    .returning({ id: schema.departments.id });
  made.departments.push(...departments.map((d) => d.id));
  ids.deptA = departments[0]!.id;
  ids.deptB = departments[1]!.id;
  const positions = await db
    .insert(schema.positions)
    .values([
      { name: `${tag} Operator A`, departmentId: ids.deptA },
      { name: `${tag} Operator B`, departmentId: ids.deptB },
    ])
    .returning({ id: schema.positions.id });
  made.positions.push(...positions.map((p) => p.id));
  ids.posA = positions[0]!.id;
  ids.posB = positions[1]!.id;

  const machines = await db
    .insert(schema.fingerprintMachines)
    .values([
      { name: `${tag} Mesin 1`, ip: IP_1 },
      { name: `${tag} Mesin 2`, ip: IP_2 },
    ])
    .returning({ id: schema.fingerprintMachines.id });
  made.machines.push(...machines.map((m) => m.id));
  machine1 = machines[0]!.id;
  machine2 = machines[1]!.id;

  const place = (dept: "A" | "B") => ({
    companyId: company!.id,
    departmentId: dept === "A" ? ids.deptA : ids.deptB,
    positionId: dept === "A" ? ids.posA : ids.posB,
  });
  const people: [string, string, "A" | "B"][] = [
    [N.alfa, "Alfa", "A"],
    [N.bravo, "Bravo", "A"],
    [N.charlie, "Charlie", "A"],
    [N.delta, "Delta", "B"],
    [N.echo, "Echo", "A"],
    [N.foxtrot, "Foxtrot", "B"],
    [N.golf, "Golf", "B"],
    [N.hotel, "Hotel", "A"],
    [N.juliet, "Juliet", "A"],
    [N.kilo, "Kilo", "A"],
    [N.lima, "Lima", "B"],
    [N.admin, "Admin", "A"],
    // Inserted high NIK first, so an order by insertion cannot pass for one by NIK.
    [N.twinHigh, "Twin", "A"],
    [N.twinLow, "Twin", "A"],
  ];
  const employees = await db
    .insert(schema.employees)
    .values(
      people.map(([nik, name, dept]) => ({
        nik,
        name: `${tag} ${name}`,
        status: "aktif" as const,
        ...place(dept),
      }))
    )
    .returning({ id: schema.employees.id, nik: schema.employees.nik });
  made.employees.push(...employees.map((e) => e.id));
  const idOf = (nik: string) => employees.find((e) => e.nik === nik)!.id;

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
    documentId: documents[DEPT_A.includes(nik) ? 0 : 1]!.id,
    employeeId: idOf(nik),
    date,
    code,
  });
  await db
    .insert(schema.rosterDays)
    .values([
      rostered(N.alfa, DAY, "D"),
      rostered(N.bravo, DAY, "D"),
      rostered(N.charlie, DAY, "D"),
      rostered(N.delta, DAY, "OBC"),
      rostered(N.foxtrot, DAY, "N"),
      rostered(N.golf, DAY, "N"),
      rostered(N.juliet, DAY, "N"),
      rostered(N.lima, DAY, "D"),
      rostered(N.kilo, PREVIOUS, "D"),
    ]);

  const tap = (
    nik: string,
    extra: Partial<typeof schema.fingerReadings.$inferInsert>
  ) => ({ nik, date: DAY, ...extra });
  await db.insert(schema.fingerReadings).values([
    tap(N.alfa, { firstInAt: `${DAY} 05:01:00`, firstInIp: IP_1 }),
    tap(N.bravo, { firstInAt: `${DAY} 06:30:00`, firstInIp: IP_2 }),
    tap(N.delta, { firstInAt: `${DAY} 07:00:00`, firstInIp: IP_1 }),
    tap(N.echo, { firstInAt: `${DAY} 05:10:00`, firstInIp: IP_2 }),
    // The wrong-button tap at 06:20 is not the night shift's arrival.
    tap(N.foxtrot, {
      firstInAt: `${DAY} 06:20:00`,
      firstInIp: IP_2,
      firstInPmAt: `${DAY} 17:00:00`,
      firstInPmIp: IP_1,
    }),
    tap(N.golf, { firstInAt: `${DAY} 06:20:00`, firstInIp: IP_1 }),
    tap(N.hotel, { firstOutAt: `${DAY} 06:00:00`, firstOutIp: IP_1 }),
    tap(N.india, { firstInAt: `${DAY} 05:05:00`, firstInIp: IP_UNREGISTERED }),
    tap(N.juliet, { firstInPmAt: `${DAY} 18:00:00`, firstInPmIp: IP_2 }),
    // Rostered D, but only the afternoon tap: the day shift was not seen.
    tap(N.lima, { firstInPmAt: `${DAY} 13:00:00`, firstInPmIp: IP_1 }),
    ...[N.twinHigh, N.twinLow].map((nik) => ({
      nik,
      date: TWINS_DAY,
      firstInAt: `${TWINS_DAY} 05:15:00`,
      firstInIp: IP_1,
    })),
  ]);
});

afterAll(async () => {
  await db
    .delete(schema.fingerReadings)
    .where(inArray(schema.fingerReadings.nik, ALL));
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
  if (made.machines.length)
    await db
      .delete(schema.fingerprintMachines)
      .where(inArray(schema.fingerprintMachines.id, made.machines));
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
  test("answers { rows, total, page, pageSize, present, lastSyncedAt }, ten to a page", async () => {
    const page = await list(`date=on.${DAY}&roster=all`);
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(10);
    expect(page.total).toBe(10);
    expect(page.rows).toHaveLength(10);
    expect(page).toHaveProperty("lastSyncedAt");
    expect(page.totalAllShifts).toBeUndefined();
  });

  test("there is no unbounded mode: a small page is a small page", async () => {
    const page = await list(`date=on.${DAY}&roster=all&pageSize=3&page=2`);
    expect(page.rows).toHaveLength(3);
    expect(page.total).toBe(10);
    expect(page.present).toBe(7);
  });

  test("a page past the end is empty with the true total and present", async () => {
    const page = await list(`date=on.${DAY}&roster=all&pageSize=5&page=9`);
    expect(page.rows).toEqual([]);
    expect(page.total).toBe(10);
    expect(page.present).toBe(7);
    expect(page.page).toBe(9);
  });

  /* `?page=1e15` is a whole number to the validator but an OFFSET the database
     cannot take: it used to be a 500. */
  test("an absurd page is an empty page with the true total, not a 500", async () => {
    for (const absurd of ["1e15", "1e17", "1e300", "9007199254740991"]) {
      const page = await list(
        `date=on.${DAY}&roster=all&pageSize=100&page=${absurd}`
      );
      expect(page.rows).toEqual([]);
      expect(page.total).toBe(10);
      expect(page.present).toBe(7);
    }
  });

  test("it says which shift the desk is asking about, by the site's clock", async () => {
    const page = await list(`date=on.${DAY}&roster=all`);
    expect(page.deskShift).toBe(
      deskShift(new Date()).shift === "day" ? "D" : "N"
    );
    // Whatever Roster says: the field is the default's meaning, not the filter.
    expect(
      (
        await list(
          `date=on.${DAY}&roster=in.${page.deskShift === "D" ? "N" : "D"}`
        )
      ).deskShift
    ).toBe(page.deskShift);
  });

  test("a reversed or over-62-day range is 422 invalid_range, on the list and the export", async () => {
    for (const range of [
      `between.${DAY},${PREVIOUS}`,
      "between.1998-01-01,1998-04-10",
    ]) {
      for (const path of ["/attendance/", "/attendance/export"]) {
        const res = await get(`${path}?date=${range}`, await manpower());
        expect(res.status).toBe(422);
        expect(((await res.json()) as { code: string }).code).toBe(
          "invalid_range"
        );
      }
    }
  });

  test("62 days, both ends counted, is accepted", async () => {
    const res = await get(
      "/attendance/?date=between.1998-02-08,1998-04-10&roster=all",
      await manpower()
    );
    expect(res.status).toBe(200);
  });
});

describe("taps and no-shows in one list", () => {
  test("the day's rows: every IN tap and every rostered no-show, once each", async () => {
    const page = await on();
    expect(sorted(page)).toEqual(
      these(
        N.alfa,
        N.bravo,
        N.charlie,
        N.delta,
        N.echo,
        N.foxtrot,
        N.golf,
        N.india,
        N.juliet,
        N.lima
      )
    );
    expect(new Set(niks(page)).size).toBe(page.rows.length);
  });

  test("a rostered D with no IN is a no-show, once", async () => {
    const charlie = rowOf(await on(), N.charlie);
    expect(charlie).toMatchObject({
      status: "no-show",
      rosterCode: "D",
      firstInAt: null,
      firstInIp: null,
      firstInMachine: null,
      late: null,
      date: DAY,
    });
  });

  test("a night shift's IN is read from its own column, never the morning tap", async () => {
    const page = await on();
    expect(rowOf(page, N.foxtrot)).toMatchObject({
      status: "on-time",
      rosterCode: "N",
      firstInAt: `${DAY} 17:00:00`,
      firstInIp: IP_1,
      late: false,
    });
    expect(rowOf(page, N.juliet)).toMatchObject({
      status: "late",
      firstInAt: `${DAY} 18:00:00`,
      late: true,
    });
    // Only the morning tap: the night shift was not seen.
    expect(rowOf(page, N.golf)).toMatchObject({
      status: "no-show",
      firstInAt: null,
    });
  });

  test("a day shift with only an afternoon tap is a no-show, not an arrival", async () => {
    expect(rowOf(await on(), N.lima)).toMatchObject({
      status: "no-show",
      firstInAt: null,
    });
  });

  test("an OUT-only reading is not a row", async () => {
    expect(niks(await on())).not.toContain(N.hotel);
    expect(niks(await on(`q=${N.hotel}`))).toEqual([]);
  });

  test("the people columns come from the register; an unknown NIK still has its tap", async () => {
    const page = await on();
    expect(rowOf(page, N.alfa)).toMatchObject({
      name: `${tag} Alfa`,
      department: `${tag} A`,
      position: `${tag} Operator A`,
      company: `${tag} PT`,
      firstInMachine: `${tag} Mesin 1`,
    });
    expect(rowOf(page, N.india)).toMatchObject({
      name: null,
      department: null,
      status: "unknown",
      // Not registered: the address stays, as before.
      firstInMachine: IP_UNREGISTERED,
    });
  });

  test("a range reads each day; a no-show of the day before keeps its own date", async () => {
    const page = await list(
      `date=between.${PREVIOUS},${DAY}&roster=all&pageSize=25`
    );
    expect(page.total).toBe(11);
    expect(rowOf(page, N.kilo)).toMatchObject({
      date: PREVIOUS,
      status: "no-show",
    });
  });
});

describe("status", () => {
  test("each row's status is what the contracts' rule says of its columns", async () => {
    const page = await on();
    for (const row of page.rows)
      expect(row.status).toBe(attendanceStatusOf(row));
  });

  test("each of the five statuses", async () => {
    const status = async (value: string) =>
      sorted(await on(`status=in.${value}`));
    expect(await status("no-show")).toEqual(these(N.charlie, N.golf, N.lima));
    expect(await status("late")).toEqual(these(N.bravo, N.juliet));
    expect(await status("off-roster")).toEqual(these(N.delta));
    expect(await status("unknown")).toEqual(these(N.echo, N.india));
    expect(await status("on-time")).toEqual(these(N.alfa, N.foxtrot));
  });

  test("each row says its own status; an off-roster tap is not late nor on time", async () => {
    const page = await on();
    expect(Object.fromEntries(page.rows.map((r) => [r.nik, r.status]))).toEqual(
      {
        [N.alfa]: "on-time",
        [N.bravo]: "late",
        [N.charlie]: "no-show",
        [N.delta]: "off-roster",
        [N.echo]: "unknown",
        [N.foxtrot]: "on-time",
        [N.golf]: "no-show",
        [N.india]: "unknown",
        [N.juliet]: "late",
        [N.lima]: "no-show",
      }
    );
    expect(rowOf(page, N.delta)).toMatchObject({
      rosterCode: "OBC",
      late: null,
    });
    expect(rowOf(page, N.echo)).toMatchObject({ rosterCode: null, late: null });
  });

  test("any of several, none of, and a malformed value is ignored", async () => {
    expect(sorted(await on("status=in.late,off-roster"))).toEqual(
      these(N.bravo, N.juliet, N.delta)
    );
    expect(sorted(await on("status=notin.no-show,on-time,unknown"))).toEqual(
      these(N.bravo, N.juliet, N.delta)
    );
    expect((await on("status=in.nonsense")).total).toBe(10);
  });
});

describe("search", () => {
  test("matches the name or the NIK, literally", async () => {
    expect(niks(await on("q=charlie"))).toEqual([N.charlie]);
    expect(niks(await on(`q=${N.golf}`))).toEqual([N.golf]);
    expect(niks(await on("q=%25"))).toEqual([]);
    expect((await on("q=%20")).total).toBe(10);
  });

  test("the total and present follow it", async () => {
    const page = await on("q=a");
    expect(page.total).toBe(page.rows.length);
    expect(page.present).toBe(page.rows.filter((r) => r.firstInAt).length);
  });
});

describe("Roster", () => {
  test("D, N and Semua", async () => {
    const by = (roster: string) =>
      list(`date=on.${DAY}&roster=${roster}&pageSize=25`);
    expect(sorted(await by("in.D"))).toEqual(
      these(N.alfa, N.bravo, N.charlie, N.lima)
    );
    expect(sorted(await by("in.N"))).toEqual(
      these(N.foxtrot, N.golf, N.juliet)
    );
    // Semua holds the taps with no roster and with an off-day code.
    const all = await by("all");
    expect(sorted(all)).toContain(N.delta);
    expect(sorted(all)).toContain(N.echo);
    expect(sorted(all)).toContain(N.india);
    expect(all.total).toBe(10);
  });

  test("both shifts listed narrow to the rostered rows, not to Semua", async () => {
    const page = await list(`date=on.${DAY}&roster=in.D,N&pageSize=25`);
    expect(sorted(page)).toEqual(
      these(N.alfa, N.bravo, N.charlie, N.lima, N.foxtrot, N.golf, N.juliet)
    );
  });

  test("none of D keeps the other shift, the off-day codes and the unrostered", async () => {
    const page = await list(`date=on.${DAY}&roster=notin.D&pageSize=25`);
    expect(sorted(page)).toEqual(
      these(N.foxtrot, N.golf, N.juliet, N.delta, N.echo, N.india)
    );
  });

  test("with no Roster in the request, it is the desk shift: D before noon, N from noon", async () => {
    const code = deskShift(new Date()).shift === "day" ? "D" : "N";
    const page = await list(`date=on.${DAY}&pageSize=25`);
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.every((r) => r.rosterCode === code)).toBe(true);
    expect(page.total).toBe(code === "D" ? 4 : 3);
  });

  test("an unknown Roster value reads as the default, not as every shift", async () => {
    const code = deskShift(new Date()).shift === "day" ? "D" : "N";
    const page = await list(`date=on.${DAY}&roster=in.X&pageSize=25`);
    expect(page.rows.every((r) => r.rosterCode === code)).toBe(true);
  });
});

describe("the empty state's count", () => {
  test("totalAllShifts is sent only when rows is empty and Roster narrows", async () => {
    const narrowed = await list(`date=on.${PREVIOUS}&roster=in.N`);
    expect(narrowed.rows).toEqual([]);
    expect(narrowed.total).toBe(0);
    expect(narrowed.totalAllShifts).toBe(1);

    // Not empty: not sent.
    expect(
      (await list(`date=on.${PREVIOUS}&roster=in.D`)).totalAllShifts
    ).toBeUndefined();
    // Empty, but Roster is not what narrows it.
    expect(
      (await list(`date=on.${EMPTY_DAY}&roster=all`)).totalAllShifts
    ).toBeUndefined();
  });

  test("it counts the same request with Roster lifted, filters kept", async () => {
    const page = await list(
      `date=on.${DAY}&roster=in.N&status=in.off-roster,unknown`
    );
    expect(page.rows).toEqual([]);
    expect(page.totalAllShifts).toBe(3);
  });
});

describe("present", () => {
  test("counts the rows with a tap over the whole filtered set, not the page", async () => {
    const all = await on();
    expect(all.present).toBe(7);
    const small = await list(`date=on.${DAY}&roster=all&pageSize=5&page=2`);
    expect(small.present).toBe(7);
    expect((await on("status=in.no-show")).present).toBe(0);
    expect((await on("status=in.late")).present).toBe(2);
    expect((await on("roster=in.N")).present).toBe(2);
  });
});

describe("the other filters", () => {
  test("Departemen, Jabatan and Perusahaan, any of and none of", async () => {
    expect(sorted(await on(`department=in.${ids.deptB}`))).toEqual(
      these(N.delta, N.foxtrot, N.golf, N.lima)
    );
    expect(sorted(await on(`position=in.${ids.posA}`))).toEqual(
      these(N.alfa, N.bravo, N.charlie, N.echo, N.juliet)
    );
    expect((await on(`company=in.${ids.company}`)).total).toBe(9);
    // None of keeps the tap the register does not know.
    expect(sorted(await on(`department=notin.${ids.deptA}`))).toEqual(
      these(N.delta, N.foxtrot, N.golf, N.lima, N.india)
    );
    expect(sorted(await on(`company=notin.${ids.company}`))).toEqual(
      these(N.india)
    );
  });

  test("each of the four, with each operator, through the same list", async () => {
    // [parameter, an id, the rows it matches]; none of is the complement.
    const cases: [string, string, string[]][] = [
      ["department", ids.deptA, [N.alfa, N.bravo, N.charlie, N.echo, N.juliet]],
      ["position", ids.posB, [N.delta, N.foxtrot, N.golf, N.lima]],
      [
        "company",
        ids.company,
        [
          N.alfa,
          N.bravo,
          N.charlie,
          N.delta,
          N.echo,
          N.foxtrot,
          N.golf,
          N.juliet,
          N.lima,
        ],
      ],
      ["machine", machine2, [N.bravo, N.echo, N.juliet]],
    ];
    const everyone = niks(await on()).sort();
    for (const [param, id, matches] of cases) {
      const any = sorted(await on(`${param}=in.${id}`));
      const none = sorted(await on(`${param}=notin.${id}`));
      expect(any).toEqual(these(...matches));
      expect(none).toEqual(everyone.filter((n) => !matches.includes(n)));
    }
  });

  test("Jabatan none of keeps the other position and the tap the register does not know", async () => {
    expect(sorted(await on(`position=notin.${ids.posA}`))).toEqual(
      these(N.delta, N.foxtrot, N.golf, N.lima, N.india)
    );
  });

  test("Mesin matches the machine of the arrival tap; a no-show never matches any of", async () => {
    expect(sorted(await on(`machine=in.${machine1}`))).toEqual(
      // Foxtrot's own (PM) tap was on machine 1; golf is a no-show.
      these(N.alfa, N.delta, N.foxtrot)
    );
    expect(sorted(await on(`machine=in.${machine2}`))).toEqual(
      these(N.bravo, N.echo, N.juliet)
    );
    expect(sorted(await on(`machine=in.${machine1},${machine2}`))).toEqual(
      these(N.alfa, N.bravo, N.delta, N.echo, N.foxtrot, N.juliet)
    );
  });

  test("none of a machine keeps the no-shows and the unregistered address", async () => {
    expect(sorted(await on(`machine=notin.${machine1}`))).toEqual(
      these(N.bravo, N.echo, N.juliet, N.india, N.charlie, N.golf, N.lima)
    );
  });

  test("fields combine with AND; malformed ones are ignored", async () => {
    expect(
      sorted(await on(`department=in.${ids.deptA}&status=in.late`))
    ).toEqual(these(N.bravo, N.juliet));
    expect((await on("department=nonsense&machine=in.zzz")).total).toBe(10);
  });
});

describe("order and sort", () => {
  test("default: day newest first, then no-show, late, off-roster, unknown, on-time, then name, then NIK", async () => {
    const page = await list(
      `date=between.${PREVIOUS},${DAY}&roster=all&pageSize=25`
    );
    expect(niks(page)).toEqual([
      // no-show
      N.charlie,
      N.golf,
      N.lima,
      // late
      N.bravo,
      N.juliet,
      // off-roster
      N.delta,
      // unknown: a name before none
      N.echo,
      N.india,
      // on time
      N.alfa,
      N.foxtrot,
      // the day before
      N.kilo,
    ]);
  });

  test("Tanggal sorts both ways, ties on name", async () => {
    const range = `date=between.${PREVIOUS},${DAY}&roster=all&pageSize=25`;
    const desc = await list(`${range}&sort=date.desc`);
    const asc = await list(`${range}&sort=date.asc`);
    expect(niks(desc)[niks(desc).length - 1]).toBe(N.kilo);
    expect(niks(asc)[0]).toBe(N.kilo);
    // Inside the day, by name (the unregistered NIK, with none, last).
    expect(niks(asc).slice(1)).toEqual([
      N.alfa,
      N.bravo,
      N.charlie,
      N.delta,
      N.echo,
      N.foxtrot,
      N.golf,
      N.juliet,
      N.lima,
      N.india,
    ]);
  });

  test("Jam masuk sorts both ways and keeps the no-shows last", async () => {
    const desc = await on("sort=in.desc");
    expect(niks(desc)).toEqual([
      N.juliet,
      N.foxtrot,
      N.delta,
      N.bravo,
      N.echo,
      N.india,
      N.alfa,
      N.charlie,
      N.golf,
      N.lima,
    ]);
    const asc = await on("sort=in.asc");
    expect(niks(asc)).toEqual([
      N.alfa,
      N.india,
      N.echo,
      N.bravo,
      N.delta,
      N.foxtrot,
      N.juliet,
      N.charlie,
      N.golf,
      N.lima,
    ]);
  });

  test("equal rows are broken by name and then NIK, in both directions of both sorts", async () => {
    const twins = (sort: string) =>
      list(`date=on.${TWINS_DAY}&roster=all&sort=${sort}`);
    for (const sort of ["in.desc", "in.asc", "date.desc", "date.asc"]) {
      // Same name, same tap time, same day: the NIK is the last word, and it
      // does not flip with the direction.
      expect(niks(await twins(sort))).toEqual([N.twinLow, N.twinHigh]);
    }
    // And across days: the same day, so the tie-break is stable between calls.
    expect(niks(await twins("in.asc"))).toEqual(niks(await twins("in.asc")));
  });

  test("a malformed sort is the default order", async () => {
    expect(niks(await on("sort=name.asc"))).toEqual(niks(await on()));
    expect(niks(await on("sort=in"))).toEqual(niks(await on()));
  });

  test("a page of a sorted list is a slice of it, with no row twice", async () => {
    const whole = niks(await on("sort=in.asc"));
    const pages = [
      ...niks(await list(`date=on.${DAY}&roster=all&sort=in.asc&pageSize=4`)),
      ...niks(
        await list(`date=on.${DAY}&roster=all&sort=in.asc&pageSize=4&page=2`)
      ),
      ...niks(
        await list(`date=on.${DAY}&roster=all&sort=in.asc&pageSize=4&page=3`)
      ),
    ];
    expect(pages).toEqual(whole);
  });
});

describe("the export", () => {
  const exportQuery = (extra = "") =>
    `date=on.${DAY}&roster=all${extra ? `&${extra}` : ""}`;

  test("the same rows in the same order as the unpaged list, and the glossary's keterangan", async () => {
    const cookie = await manpower();
    const { rows } = await workbook(
      `/attendance/export?${exportQuery("sort=in.asc")}`,
      cookie
    );
    const listed = await on("sort=in.asc");
    expect(rows.map((r) => r.nik)).toEqual(niks(listed));
    const byNik = Object.fromEntries(rows.map((r) => [r.nik, r]));
    expect(byNik[N.charlie]!.keterangan).toBe("Tidak tap");
    expect(byNik[N.golf]!.keterangan).toBe("Tidak tap");
    expect(byNik[N.delta]!.keterangan).toBe("Roster tidak cocok");
    expect(byNik[N.bravo]!.keterangan).toBe("Terlambat");
    expect(byNik[N.alfa]!.keterangan).toBe("Tepat waktu");
    expect(byNik[N.echo]!.keterangan).toBe("Tidak diketahui");
    expect(byNik[N.bravo]).toMatchObject({
      jam_masuk: "06:30:00",
      mesin_masuk: `${tag} Mesin 2`,
      telat: "YA",
      roster: "D",
    });
    expect(byNik[N.alfa]!.telat).toBe("TIDAK");
    expect(byNik[N.echo]!.telat).toBe("");
  });

  test("it follows the search and filters, and ignores paging", async () => {
    const cookie = await manpower();
    const { rows } = await workbook(
      `/attendance/export?${exportQuery("status=in.late,no-show&pageSize=1&page=2")}`,
      cookie
    );
    expect(rows.map((r) => r.nik).sort()).toEqual(
      these(N.bravo, N.juliet, N.charlie, N.golf, N.lima)
    );
  });

  test("it applies Departemen, Jabatan, Perusahaan and Mesin, any of and none of", async () => {
    const cookie = await manpower();
    const exported = async (extra: string) =>
      (await workbook(`/attendance/export?${exportQuery(extra)}`, cookie)).rows
        .map((r) => r.nik)
        .sort();
    for (const filter of [
      `department=in.${ids.deptB}`,
      `department=notin.${ids.deptB}`,
      `position=in.${ids.posA}`,
      `position=notin.${ids.posA}`,
      `company=in.${ids.company}`,
      `company=notin.${ids.company}`,
      `machine=in.${machine1}`,
      // The no-shows stay: they have no machine.
      `machine=notin.${machine1}`,
      `department=in.${ids.deptA}&machine=in.${machine2}`,
    ])
      expect(await exported(filter)).toEqual(sorted(await on(filter)));
    expect(await exported(`machine=in.${machine1}`)).not.toContain(N.charlie);
    expect(await exported(`machine=notin.${machine1}`)).toContain(N.charlie);
  });

  test("the file name keeps the dates, resolved from the request", async () => {
    const cookie = await manpower();
    expect(
      (await workbook(`/attendance/export?${exportQuery()}`, cookie))
        .disposition
    ).toContain(`absensi-${DAY}.xlsx`);
    expect(
      (
        await workbook(
          `/attendance/export?date=between.${PREVIOUS},${DAY}&roster=all`,
          cookie
        )
      ).disposition
    ).toContain(`absensi-${PREVIOUS}-sd-${DAY}.xlsx`);
  });
});

describe("grants and scope", () => {
  test("no session is 401; no grant on attendance is 403", async () => {
    for (const path of ["/attendance/", "/attendance/export"]) {
      expect((await get(`${path}?date=on.${DAY}`)).status).toBe(401);
      expect(
        (
          await get(
            `${path}?date=on.${DAY}`,
            await caller("all", null, "fit-to-work")
          )
        ).status
      ).toBe(403);
    }
  });

  test("view only cannot Sync", async () => {
    const res = await get(
      "/attendance/sync",
      await caller("all", null),
      "POST"
    );
    expect(res.status).toBe(403);
  });

  test("a department-scoped account is limited on the page, the total, present and the export", async () => {
    const admin = await caller("dept", N.admin);
    const page = await list(`date=on.${DAY}&roster=all&pageSize=25`, admin);
    expect(sorted(page)).toEqual(
      these(N.alfa, N.bravo, N.charlie, N.echo, N.juliet)
    );
    expect(page.total).toBe(5);
    // The unregistered NIK is outside every scope but all.
    expect(niks(page)).not.toContain(N.india);
    expect(page.present).toBe(4);
    const { rows } = await workbook(
      `/attendance/export?date=on.${DAY}&roster=all`,
      admin
    );
    expect(rows.map((r) => r.nik).sort()).toEqual(sorted(page));
  });

  test("a department-scoped account cannot filter its way out of its department", async () => {
    const admin = await caller("dept", N.admin);
    const own = these(N.alfa, N.bravo, N.charlie, N.echo, N.juliet);
    const read = (query: string) =>
      list(`date=on.${DAY}&roster=all&pageSize=25&${query}`, admin);
    // Asking for the other department is an empty list, not a leak.
    expect((await read(`department=in.${ids.deptB}`)).total).toBe(0);
    // Excluding its own, or every company but its own, leaves nothing either.
    expect((await read(`department=notin.${ids.deptA}`)).total).toBe(0);
    expect((await read(`company=notin.${ids.company}`)).total).toBe(0);
    // Jabatan and Mesin narrow inside the department.
    expect(sorted(await read(`position=in.${ids.posA}`))).toEqual(own);
    expect((await read(`position=in.${ids.posB}`)).total).toBe(0);
    expect(sorted(await read(`machine=in.${machine2}`))).toEqual(
      these(N.bravo, N.echo, N.juliet)
    );
    const { rows } = await workbook(
      `/attendance/export?date=on.${DAY}&roster=all&department=in.${ids.deptB}`,
      admin
    );
    expect(rows).toEqual([]);
  });

  test("the scope also bounds the empty state's count", async () => {
    const admin = await caller("dept", N.admin);
    const page = await list(
      `date=on.${DAY}&roster=in.N&status=in.off-roster`,
      admin
    );
    expect(page.rows).toEqual([]);
    // Delta (off-roster, department B) is not the dept account's to count.
    expect(page.totalAllShifts).toBe(0);
  });

  test("a self-scoped account reads its own rows only; with no NIK, none", async () => {
    const me = await caller("self", N.alfa);
    const page = await list(`date=on.${DAY}&roster=all`, me);
    expect(niks(page)).toEqual([N.alfa]);
    expect(page.total).toBe(1);
    expect(page.present).toBe(1);
    const nobody = await caller("self", null);
    expect((await list(`date=on.${DAY}&roster=all`, nobody)).total).toBe(0);
  });
});
