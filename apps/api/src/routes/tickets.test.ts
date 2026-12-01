/**
 * Filtering the ticket list.
 *
 * What is worth being wrong about here is *where* the filter runs. Applied in
 * the browser it would narrow five hundred rows that the database had already
 * chosen, and the counts under the table would answer a different question
 * than the table shows — which is the one question this screen exists for:
 * "how many failed in my department".
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/routes/tickets.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../auth/session";
import { db, schema } from "../db";
import { env } from "../env";
import { localDate } from "../scheduler";
import { atSiteMidnight } from "../site-clock.testing";
import { ticketRoutes } from "./tickets";

const app = new Elysia().use(ticketRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Tiket ${uid()}`;
/** Far enough back that no real muster shares it. */
const DAY = "1998-04-02";
const ip = "203.0.113.77";

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  departments: [] as string[],
  niks: [] as string[],
  printers: [] as string[],
};

let admin: { cookie: string };

type TicketList = {
  total: number;
  page: number;
  pageSize: number;
  printed: number;
  failed: number;
  dry: number;
  departments: { id: string; name: string }[];
  rows: {
    nik: string;
    name: string | null;
    department: string | null;
    shift: "day" | "night";
    role: "standing" | "spare" | null;
    status: string;
  }[];
};

async function makeUser() {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-tiket-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values([{ roleId: role!.id, menuSlug: "tiket", mode: "manage" }]);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return { cookie: `${SESSION_COOKIE}=${session.id}` };
}

/* Departments are unique per company, and two of these people share one. */
const deptIds = new Map<string, string>();

/** One person in one department, and the slip they were handed. */
async function person(input: {
  nik: string;
  name: string;
  department: string;
  shift: "day" | "night";
  role: "standing" | "spare";
  status: "printed" | "failed" | "dry";
}) {
  const [company] = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .limit(1);
  const deptName = `${tag} ${input.department}`;
  let deptId = deptIds.get(deptName);
  if (!deptId) {
    const [dept] = await db
      .insert(schema.departments)
      .values({ name: deptName, companyId: company!.id })
      .returning({ id: schema.departments.id });
    deptId = dept!.id;
    deptIds.set(deptName, deptId);
    made.departments.push(deptId);
  }

  /* Any position will do — what is under test is the department filter. */
  const [position] = await db
    .select({ id: schema.positions.id })
    .from(schema.positions)
    .limit(1);

  const [employee] = await db
    .insert(schema.employees)
    .values({
      nik: input.nik,
      name: input.name,
      departmentId: deptId,
      companyId: company!.id,
      positionId: position!.id,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(employee!.id);
  made.niks.push(input.nik);

  await db.insert(schema.tickets).values({
    nik: input.nik,
    date: DAY,
    shift: input.shift,
    ip,
    status: input.status,
    contentHash: uid(),
    preview: "x",
    fields: { at: `${DAY} 05:00:00`, seat: null, role: input.role },
  });
  return deptName;
}

let miningName = "";

beforeAll(async () => {
  admin = await makeUser();
  miningName = await person({
    nik: "ZZ70000001",
    name: "Ahmad Tetap",
    department: "MINING",
    shift: "day",
    role: "standing",
    status: "printed",
  });
  await person({
    nik: "ZZ70000002",
    name: "Budi Spare",
    department: "MINING",
    shift: "day",
    role: "spare",
    status: "failed",
  });
  await person({
    nik: "ZZ70000003",
    name: "Candra Malam",
    department: "PLANT",
    shift: "night",
    role: "standing",
    status: "dry",
  });
});

afterAll(async () => {
  if (made.printers.length)
    await db
      .delete(schema.printers)
      .where(inArray(schema.printers.id, made.printers));
  if (made.niks.length)
    await db
      .delete(schema.tickets)
      .where(inArray(schema.tickets.nik, made.niks));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  /* The redis client is shared across every suite in the process, so closing
     it here would take out whichever file runs next — which is what it did
     when this suite first ran alongside the others. */
});

const list = async (params: Record<string, string> = {}) => {
  const query = new URLSearchParams({ date: DAY, ...params });
  const response = await app.handle(
    new Request(`http://localhost/tickets?${query}`, {
      headers: { cookie: admin.cookie },
    })
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as TicketList;
  /* The dev register holds other people's tickets; these assertions are
     about ours. */
  /* The dev register holds other people's tickets on other dates; these
     assertions are about ours. */
  return {
    ...body,
    rows: body.rows.filter((r) => r.nik.startsWith("ZZ7")),
  };
};

describe("who the list shows", () => {
  test("everybody on the date when nothing is asked", async () => {
    const body = await list();
    expect(body.rows.map((r) => r.nik).sort()).toEqual([
      "ZZ70000001",
      "ZZ70000002",
      "ZZ70000003",
    ]);
  });

  test("a department narrows it", async () => {
    const body = await list({ departmentId: deptIds.get(miningName)! });
    expect(body.rows.map((r) => r.nik).sort()).toEqual([
      "ZZ70000001",
      "ZZ70000002",
    ]);
  });

  test("a shift narrows it", async () => {
    const body = await list({ shift: "night" });
    expect(body.rows.map((r) => r.nik)).toEqual(["ZZ70000003"]);
  });

  /* Stored in the slip's own fields, not a column — it is part of the paper. */
  test("the kind of operator narrows it", async () => {
    const body = await list({ role: "spare" });
    expect(body.rows.map((r) => r.nik)).toEqual(["ZZ70000002"]);
  });

  test("a status narrows it", async () => {
    const body = await list({ status: "failed" });
    expect(body.rows.map((r) => r.nik)).toEqual(["ZZ70000002"]);
  });

  test("the search matches a name or a NIK", async () => {
    expect((await list({ q: "Candra" })).rows.map((r) => r.nik)).toEqual([
      "ZZ70000003",
    ]);
    expect((await list({ q: "70000001" })).rows.map((r) => r.nik)).toEqual([
      "ZZ70000001",
    ]);
  });

  test("filters combine rather than replace one another", async () => {
    const body = await list({
      departmentId: deptIds.get(miningName)!,
      role: "standing",
    });
    expect(body.rows.map((r) => r.nik)).toEqual(["ZZ70000001"]);
  });
});

describe("which day it means when none is given", () => {
  test("the site's local day", () =>
    atSiteMidnight(async (now) => {
      const response = await app.handle(
        new Request("http://localhost/tickets", {
          headers: { cookie: admin.cookie },
        })
      );
      const body = (await response.json()) as { date: string };

      expect(body.date).toBe(localDate(now));
    }));
});

describe("what the list says about itself", () => {
  /*
   * The counts follow the filter. Somebody filtering to their own department
   * is asking how many of *their* people are owed a slip, and a footer
   * counting the whole site would answer a question nobody asked.
   */
  test("the counts are of the filtered set, not the day", async () => {
    const all = await list();
    expect(all.printed).toBeGreaterThanOrEqual(1);

    const failedOnly = await list({ status: "failed" });
    expect(failedOnly.printed).toBe(0);
    expect(failedOnly.dry).toBe(0);
    expect(failedOnly.failed).toBeGreaterThanOrEqual(1);
  });

  /* Otherwise picking a department empties the list you would use to pick a
     different one. */
  test("the department options survive a department filter", async () => {
    const body = await list({ departmentId: deptIds.get(miningName)! });
    const names = body.departments.map((d) => d.name);
    expect(names).toContain(miningName);
    expect(names).toContain(`${tag} PLANT`);
    expect(body.departments).toContainEqual({
      id: deptIds.get(miningName)!,
      name: miningName,
    });
  });

  test("a slip carries the department, shift and kind it was issued under", async () => {
    const [row] = (await list({ q: "ZZ70000002" })).rows;
    expect(row).toMatchObject({
      department: miningName,
      shift: "day",
      role: "spare",
    });
  });
});

describe("a page at a time", () => {
  /* A muster day holds more slips than one screen; the API pages them, as it
     does Roster corrections, rather than cutting the day at five hundred. */
  const ours = {
    departmentId: [deptIds.get(miningName)!, deptIds.get(`${tag} PLANT`)!].join(
      ","
    ),
  };

  test("pages hold every slip once, and say how many there are", async () => {
    const first = await list({ ...ours, pageSize: "2", page: "1" });
    const second = await list({ ...ours, pageSize: "2", page: "2" });

    expect(first.rows).toHaveLength(2);
    expect(second.rows).toHaveLength(1);
    expect(first.total).toBe(3);
    expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect([...first.rows, ...second.rows].map((r) => r.nik).sort()).toEqual([
      "ZZ70000001",
      "ZZ70000002",
      "ZZ70000003",
    ]);
  });

  test("the counts are of the whole filtered set, not the page", async () => {
    const body = await list({ ...ours, pageSize: "1" });

    expect(body.rows).toHaveLength(1);
    expect(body.printed + body.failed + body.dry).toBe(3);
  });

  test("the first page of 25 when nothing is said", async () => {
    const body = await list(ours);

    expect(body).toMatchObject({ page: 1, pageSize: 25, total: 3 });
  });

  test("a page size over the bound, or page 0, is a 422", async () => {
    for (const bad of ["pageSize=201", "page=0"]) {
      const response = await app.handle(
        new Request(`http://localhost/tickets?date=${DAY}&${bad}`, {
          headers: { cookie: admin.cookie },
        })
      );
      expect(response.status).toBe(422);
    }
  });
});

describe("filtering the list", () => {
  /*
   *      dept    role      status   unit     printer
   * 01   MINING  standing  printed  —        —
   * 02   MINING  spare     failed   —        —
   * 03   PLANT   standing  dry      —        —
   * 04   —       —         printed  DT-101   ours
   *
   * 04 tapped with a NIK the register does not know, on a slip from before
   * the kind was printed, seated on a unit and sent to a printer.
   */
  let printerId = "";
  const niks = async (params: Record<string, string>) =>
    (await list(params)).rows.map((r) => r.nik).sort();

  beforeAll(async () => {
    const [printer] = await db
      .insert(schema.printers)
      .values({ name: `${tag} FILTER`, ip: "203.0.113.180", active: false })
      .returning({ id: schema.printers.id });
    printerId = printer!.id;
    await db.insert(schema.tickets).values({
      nik: "ZZ70000004",
      date: DAY,
      shift: "day",
      ip,
      printerId,
      status: "printed",
      contentHash: uid(),
      preview: "x",
      fields: { at: `${DAY} 05:01:00`, seat: { unit: "DT-101" } },
    });
  });

  /* Its own, not in `made`: the reprint cases below take any ticket of
     `made.niks` and expect one with no printer. */
  afterAll(async () => {
    await db.delete(schema.tickets).where(eq(schema.tickets.nik, "ZZ70000004"));
    await db.delete(schema.printers).where(eq(schema.printers.id, printerId));
  });

  test("the department, by id, with the unknown NIK as empty", async () => {
    const mining = deptIds.get(miningName)!;
    expect(await niks({ departmentId: mining })).toEqual([
      "ZZ70000001",
      "ZZ70000002",
    ]);
    expect(await niks({ departmentIdNot: mining })).toEqual([
      "ZZ70000003",
      "ZZ70000004",
    ]);
    expect(await niks({ departmentEmpty: "true" })).toEqual(["ZZ70000004"]);
  });

  test("the kind, with a slip that has none kept by none of", async () => {
    expect(await niks({ role: "spare" })).toEqual(["ZZ70000002"]);
    expect(await niks({ roleNot: "standing" })).toEqual([
      "ZZ70000002",
      "ZZ70000004",
    ]);
    expect(await niks({ roleEmpty: "true" })).toEqual(["ZZ70000004"]);
  });

  test("several statuses, or all but one", async () => {
    expect(await niks({ status: "printed,failed" })).toEqual([
      "ZZ70000001",
      "ZZ70000002",
      "ZZ70000004",
    ]);
    expect(await niks({ statusNot: "printed" })).toEqual([
      "ZZ70000002",
      "ZZ70000003",
    ]);
  });

  test("the unit: contains, is, and empty for a slip with no seat", async () => {
    expect(await niks({ unit: "t-1" })).toEqual(["ZZ70000004"]);
    expect(await niks({ unitIs: "dt-101" })).toEqual(["ZZ70000004"]);
    expect(await niks({ unitIs: "DT-10" })).toEqual([]);
    expect(await niks({ unitEmpty: "true" })).toEqual([
      "ZZ70000001",
      "ZZ70000002",
      "ZZ70000003",
    ]);
  });

  test("the printer, with the unsent kept by none of", async () => {
    expect(await niks({ printerId })).toEqual(["ZZ70000004"]);
    expect(await niks({ printerIdNot: printerId })).toEqual([
      "ZZ70000001",
      "ZZ70000002",
      "ZZ70000003",
    ]);
    expect(await niks({ printerEmpty: "true" })).toEqual([
      "ZZ70000001",
      "ZZ70000002",
      "ZZ70000003",
    ]);
  });

  test("does not contain drops a match on the name", async () => {
    expect(await niks({ qNot: "Ahmad" })).toEqual([
      "ZZ70000002",
      "ZZ70000003",
      "ZZ70000004",
    ]);
  });

  test("the counts follow the filters", async () => {
    const body = await list({ departmentEmpty: "true" });
    expect(body.printed).toBe(1);
    expect(body.failed).toBe(0);
  });
});

describe("a slip issued before the kind was printed on it", () => {
  /* `fields` has no `role` key on those, and guessing one would put a word on
     a reprint that the original paper never carried. */
  test("reports no kind rather than inventing one", async () => {
    await db
      .update(schema.tickets)
      .set({ fields: { at: `${DAY} 05:00:00`, seat: null } })
      .where(eq(schema.tickets.nik, "ZZ70000001"));

    const [row] = (await list({ q: "ZZ70000001" })).rows;
    expect(row!.role).toBeNull();
    /* And it is not swept up by a filter that names a kind — the other
       standing operator still is. */
    expect((await list({ role: "standing" })).rows.map((r) => r.nik)).toEqual([
      "ZZ70000003",
    ]);
  });
});

/*
 * A reprint can go to any active printer (owner, 2026-10-10): the night most
 * booth printers produced no paper, the slip could only go back to the dead
 * one. Nothing here reaches a printer — the refusals are decided first.
 */
describe("choosing the printer for a reprint", () => {
  const call = (method: string, path: string, body?: unknown) =>
    app.handle(
      new Request(`http://localhost${path}`, {
        method,
        headers: {
          cookie: admin.cookie,
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      })
    );

  test("the picker lists active printers, never a switched-off one", async () => {
    const [on] = await db
      .insert(schema.printers)
      .values({ name: `${tag} NYALA`, ip: "203.0.113.178" })
      .returning({ id: schema.printers.id });
    const [off] = await db
      .insert(schema.printers)
      .values({ name: `${tag} MATI`, ip: "203.0.113.179", active: false })
      .returning({ id: schema.printers.id });
    made.printers.push(on!.id, off!.id);

    const response = await call("GET", "/tickets/printers");
    expect(response.status).toBe(200);
    const ids = ((await response.json()) as { id: string }[]).map((p) => p.id);
    expect(ids).toContain(on!.id);
    expect(ids).not.toContain(off!.id);
  });

  /* The page deployed before this change posts no body at all; that must
     still mean "the printer it first went to", not a validation error. These
     fixtures carry no printer, so the answer is a refusal — never a 400. */
  test("a reprint with no body is still accepted as a reprint", async () => {
    const [ticket] = await db
      .select({ id: schema.tickets.id })
      .from(schema.tickets)
      .where(inArray(schema.tickets.nik, made.niks))
      .limit(1);

    const response = await call("POST", `/tickets/${ticket!.id}/reprint`);

    expect(response.status).toBe(422);
    expect(((await response.json()) as { code: string }).code).toBe(
      env.TICKET_PRINTING ? "no_printer" : "printing_off"
    );
  });

  test("a printer that does not exist is refused by name", async () => {
    const [ticket] = await db
      .select({ id: schema.tickets.id })
      .from(schema.tickets)
      .where(inArray(schema.tickets.nik, made.niks))
      .limit(1);

    const response = await call("POST", `/tickets/${ticket!.id}/reprint`, {
      printerId: crypto.randomUUID(),
    });

    expect(response.status).toBe(422);
    expect(((await response.json()) as { code: string }).code).toBe(
      env.TICKET_PRINTING ? "printer_not_found" : "printing_off"
    );
  });
});
