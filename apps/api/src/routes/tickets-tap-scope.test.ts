/**
 * Whose slips and taps a caller sees (owner, 2026-12-02).
 *
 * Tiket and Monitoring tap answered every caller for the whole site: the menu
 * grant was the only gate. A caller scoped to one department now sees that
 * department's people and nobody else's, a `self` caller only themselves, and
 * only an `all` caller the whole site. A NIK the register does not know is in
 * no department, so it is outside every scope but `all` — the fail-closed
 * answer `nikInScope` gives everywhere else.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/routes/tickets-tap-scope.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../auth/session";
import { db, schema } from "../db";
import { redis } from "../redis";
import { monitoringTapRoutes } from "./monitoring-tap";
import { ticketRoutes } from "./tickets";

const app = new Elysia().use(ticketRoutes).use(monitoringTapRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Scope Tiket ${uid()}`;
/** Far enough back that no real muster shares it. */
const DAY = "1997-05-05";
const IP = "203.0.113.88";

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  departments: [] as string[],
};

/* Two people in A, one in B, and a NIK the register has never heard of. */
const NIK = {
  alice: `ZZA1${uid()}`,
  andi: `ZZA2${uid()}`,
  bob: `ZZB1${uid()}`,
  nobody: `ZZX1${uid()}`,
};
const ALL_NIKS = Object.values(NIK);

let departmentA = "";
let departmentB = "";
const cookie = { all: "", dept: "", self: "" };
const ticketOf: Record<string, string> = {};

async function account(scope: "all" | "dept" | "self", nik: string | null) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-scope-tiket-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values([
    { roleId: role!.id, menuSlug: "tiket", mode: "manage" },
    { roleId: role!.id, menuSlug: "monitoring-tap", mode: "view" },
  ]);
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-${uid()}@uji.local`,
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

async function employee(nik: string, departmentId: string) {
  const [company] = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .limit(1);
  const [position] = await db
    .select({ id: schema.positions.id })
    .from(schema.positions)
    .limit(1);
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${nik}`,
      departmentId,
      companyId: company!.id,
      positionId: position!.id,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
}

const get = (path: string, who: string) =>
  app.handle(
    new Request(`http://localhost${path}`, { headers: { cookie: who } })
  );

const json = async <T>(path: string, who: string): Promise<T> => {
  const response = await get(path, who);
  expect(response.status).toBe(200);
  return (await response.json()) as T;
};

type TicketList = {
  total: number;
  printed: number;
  departments: { id: string }[];
  rows: { nik: string }[];
};
type TapList = {
  taps: number;
  people: number;
  total: number;
  rows: { nik: string }[];
};

/** Only this suite's people, whatever else the shared table holds. */
const ours = (rows: { nik: string }[]) =>
  rows
    .map((r) => r.nik)
    .filter((nik) => ALL_NIKS.includes(nik))
    .sort();

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .limit(1);
  const [a] = await db
    .insert(schema.departments)
    .values({ name: `${tag} A`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  const [b] = await db
    .insert(schema.departments)
    .values({ name: `${tag} B`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  departmentA = a!.id;
  departmentB = b!.id;
  made.departments.push(departmentA, departmentB);

  await employee(NIK.alice, departmentA);
  await employee(NIK.andi, departmentA);
  await employee(NIK.bob, departmentB);

  for (const nik of ALL_NIKS) {
    const [ticket] = await db
      .insert(schema.tickets)
      .values({
        nik,
        date: DAY,
        shift: "day",
        ip: IP,
        status: "printed",
        contentHash: uid(),
        preview: "x",
        fields: { at: `${DAY} 05:00:00`, seat: null, role: "standing" },
      })
      .returning({ id: schema.tickets.id });
    ticketOf[nik] = ticket!.id;
    await db
      .insert(schema.deviceTaps)
      .values({ ip: IP, nik, at: `${DAY} 05:00:00`, direction: "in" });
    await db
      .insert(schema.deviceLiveEvents)
      .values({ ip: IP, nik, at: `${DAY} 05:00:00` });
  }

  cookie.all = await account("all", null);
  cookie.dept = await account("dept", NIK.alice);
  cookie.self = await account("self", NIK.andi);
});

afterAll(async () => {
  await db.delete(schema.tickets).where(inArray(schema.tickets.nik, ALL_NIKS));
  await db.delete(schema.deviceTaps).where(eq(schema.deviceTaps.ip, IP));
  await db
    .delete(schema.deviceLiveEvents)
    .where(eq(schema.deviceLiveEvents.ip, IP));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
});

describe("Tiket", () => {
  const path = `/tickets?date=${DAY}&pageSize=100`;

  test("an all caller sees the whole site", async () => {
    const list = await json<TicketList>(path, cookie.all);
    expect(ours(list.rows)).toEqual([...ALL_NIKS].sort());
  });

  test("a department caller sees their department, counts included", async () => {
    const list = await json<TicketList>(path, cookie.dept);
    expect(ours(list.rows)).toEqual([NIK.alice, NIK.andi].sort());
    expect(list.total).toBe(2);
    expect(list.printed).toBe(2);
  });

  test("…and is offered only their department to filter by", async () => {
    const list = await json<TicketList>(path, cookie.dept);
    expect(list.departments.map((d) => d.id)).toEqual([departmentA]);
  });

  test("asking for another department narrows to nothing, not wider", async () => {
    const list = await json<TicketList>(
      `${path}&departmentId=${departmentB}`,
      cookie.dept
    );
    expect(list.rows).toEqual([]);
    expect(list.total).toBe(0);
  });

  test("a self caller sees only their own slip", async () => {
    const list = await json<TicketList>(path, cookie.self);
    expect(ours(list.rows)).toEqual([NIK.andi]);
  });

  test("another department's slip cannot be reprinted: it is not there", async () => {
    const response = await app.handle(
      new Request(`http://localhost/tickets/${ticketOf[NIK.bob]}/reprint`, {
        method: "POST",
        headers: { cookie: cookie.dept },
      })
    );
    expect(response.status).toBe(404);
  });
});

describe("Monitoring tap", () => {
  const path = `/monitoring-tap?date=${DAY}&pageSize=100`;

  test("an all caller sees the whole site", async () => {
    const list = await json<TapList>(path, cookie.all);
    expect(ours(list.rows)).toEqual([...ALL_NIKS].sort());
  });

  test("a department caller sees their department, headline included", async () => {
    const list = await json<TapList>(path, cookie.dept);
    expect(ours(list.rows)).toEqual([NIK.alice, NIK.andi].sort());
    expect(list.total).toBe(2);
    expect(list.taps).toBe(2);
    expect(list.people).toBe(2);
  });

  test("asking for another department narrows to nothing, not wider", async () => {
    const list = await json<TapList>(
      `${path}&departmentId=${departmentB}`,
      cookie.dept
    );
    expect(list.rows).toEqual([]);
  });

  test("a self caller sees only their own taps", async () => {
    const list = await json<TapList>(path, cookie.self);
    expect(ours(list.rows)).toEqual([NIK.andi]);
  });

  test("the export holds the same people as the list", async () => {
    const response = await get(
      `/monitoring-tap/export?date=${DAY}`,
      cookie.dept
    );
    expect(response.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await response.arrayBuffer());
    const niks: string[] = [];
    wb.getWorksheet("tap")!.eachRow((row, n) => {
      if (n > 1) niks.push(String(row.getCell(1).value));
    });
    expect(niks.sort()).toEqual([NIK.alice, NIK.andi].sort());
  });

  test("the live log shows a department caller only their department", async () => {
    const live = await json<{ rows: { nik: string }[] }>(
      "/monitoring-tap/live",
      cookie.dept
    );
    expect(ours(live.rows)).toEqual([NIK.alice, NIK.andi].sort());
  });
});
