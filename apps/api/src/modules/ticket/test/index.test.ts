/**
 * The ticket list over HTTP (spec #183, ticket #185): paged by the server,
 * filtered in the database, scoped, with its three counts over the whole
 * filtered set.
 *
 * What is worth being wrong about here is *where* the work runs. A cut at
 * some number of rows, or a filter applied after one, would make the counts
 * under the table answer a different question than the table shows - and that
 * question is the one this screen exists for: "how many failed in my
 * department". Dates are explicit (`on`/`between`), never relative, so no
 * assertion depends on the clock; the dates sit in 1998, where no real muster
 * shares them.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/ticket/test/index.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";
import type { Scope } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { env } from "../../../env";
import { ticketRoutes } from "../index";

const app = new Elysia().use(ticketRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Tiket ${uid()}`;
/** Far enough back that no real muster shares them. */
const DAY1 = "1998-04-02";
const DAY2 = "1998-04-03";
/** Five hundred and twenty slips: more than the old cut. */
const BIG_DAY = "1998-04-04";
/** Two slips that tie on everything but their id. */
const TIE_DAY = "1998-04-05";
const ip = "203.0.113.77";

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  departments: [] as string[],
  niks: [] as string[],
  printers: [] as string[],
};

type Row = {
  id: string;
  nik: string;
  name: string | null;
  department: string | null;
  date: string;
  shift: "day" | "night";
  role: "standing" | "spare" | null;
  status: string;
  at: string;
  printer: string | null;
};
type TicketList = {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  printed: number;
  failed: number;
  dry: number;
  printing: boolean;
};

const SLIP = {
  A: "ZZ70000001",
  B: "ZZ70000002",
  C: "ZZ70000003",
  D: "ZZ70000004",
  E: "ZZ70000005",
} as const;

/** One account with its own role: the scope and the grant are all that differ.
 *  An account's NIK is unique, so the same account is reused. */
const accounts = new Map<string, Promise<string>>();
function makeUser(opts: {
  scope?: Scope;
  mode?: "view" | "manage" | null;
  nik?: string;
}): Promise<string> {
  const key = `${opts.scope}|${opts.mode}|${opts.nik}`;
  if (!accounts.has(key)) accounts.set(key, createAccount(opts));
  return accounts.get(key)!;
}

async function createAccount(opts: {
  scope?: Scope;
  mode?: "view" | "manage" | null;
  nik?: string;
}) {
  const [role] = await db
    .insert(schema.roles)
    .values({
      slug: `zz-tiket-${uid()}`,
      name: tag,
      scope: opts.scope ?? "all",
    })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  if (opts.mode !== null)
    await db
      .insert(schema.rolePermissions)
      .values([
        { roleId: role!.id, menuSlug: "tiket", mode: opts.mode ?? "manage" },
      ]);
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      nik: opts.nik ?? null,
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

let admin: string;
const deptIds = new Map<string, string>();
const printerIds: Record<"P1" | "P2", string> = { P1: "", P2: "" };

async function department(name: string) {
  const full = `${tag} ${name}`;
  let id = deptIds.get(full);
  if (!id) {
    const [company] = await db
      .select({ id: schema.companies.id })
      .from(schema.companies)
      .limit(1);
    const [dept] = await db
      .insert(schema.departments)
      .values({ name: full, companyId: company!.id })
      .returning({ id: schema.departments.id });
    id = dept!.id;
    deptIds.set(full, id);
    made.departments.push(id);
  }
  return id;
}

/** One person in the register, and the slip they were handed. */
async function slip(input: {
  nik: string;
  name: string;
  department: string;
  date: string;
  shift: "day" | "night";
  /** Absent on a slip printed before the line existed. */
  role?: "standing" | "spare";
  status: "printed" | "failed" | "dry";
  clock: string;
  printer?: "P1" | "P2";
}) {
  const [company] = await db
    .select({ id: schema.companies.id })
    .from(schema.companies)
    .limit(1);
  const [position] = await db
    .select({ id: schema.positions.id })
    .from(schema.positions)
    .limit(1);
  const [employee] = await db
    .insert(schema.employees)
    .values({
      nik: input.nik,
      name: input.name,
      departmentId: await department(input.department),
      companyId: company!.id,
      positionId: position!.id,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(employee!.id);
  made.niks.push(input.nik);

  const [ticket] = await db
    .insert(schema.tickets)
    .values({
      nik: input.nik,
      date: input.date,
      shift: input.shift,
      ip,
      printerId: input.printer ? printerIds[input.printer] : null,
      status: input.status,
      contentHash: uid(),
      preview: "x",
      fields: {
        at: `${input.date} ${input.clock}`,
        seat: null,
        ...(input.role ? { role: input.role } : {}),
      },
    })
    .returning({ id: schema.tickets.id });
  return ticket!.id;
}

const ids: Record<string, string> = {};

beforeAll(async () => {
  admin = await makeUser({});
  const printers = await db
    .insert(schema.printers)
    .values([
      { name: `${tag} P1`, ip: "203.0.113.171" },
      { name: `${tag} P2`, ip: "203.0.113.172" },
    ])
    .returning({ id: schema.printers.id, name: schema.printers.name });
  made.printers.push(...printers.map((p) => p.id));
  printerIds.P1 = printers.find((p) => p.name.endsWith("P1"))!.id;
  printerIds.P2 = printers.find((p) => p.name.endsWith("P2"))!.id;

  ids.A = await slip({
    nik: SLIP.A,
    name: "Ahmad Tetap",
    department: "MINING",
    date: DAY1,
    shift: "day",
    role: "standing",
    status: "printed",
    clock: "05:00:00",
    printer: "P1",
  });
  ids.B = await slip({
    nik: SLIP.B,
    name: "Budi Spare",
    department: "MINING",
    date: DAY1,
    shift: "day",
    role: "spare",
    status: "failed",
    clock: "05:30:00",
    printer: "P2",
  });
  ids.C = await slip({
    nik: SLIP.C,
    name: "Candra Malam",
    department: "PLANT",
    date: DAY1,
    shift: "night",
    role: "standing",
    status: "dry",
    clock: "17:10:00",
  });
  /* A slip printed before the line existed carries no kind. */
  ids.D = await slip({
    nik: SLIP.D,
    name: "Dedi Lama",
    department: "MINING",
    date: DAY2,
    shift: "day",
    status: "printed",
    clock: "06:00:00",
    printer: "P1",
  });
  ids.E = await slip({
    nik: SLIP.E,
    name: "Eko Plant",
    department: "PLANT",
    date: DAY2,
    shift: "night",
    role: "spare",
    status: "failed",
    clock: "18:00:00",
    printer: "P2",
  });

  /* Two slips that differ in nothing the order reads. */
  for (const n of ["1", "2"])
    ids[`T${n}`] = await slip({
      nik: `ZZ7T000000${n}`,
      name: `Tie ${n}`,
      department: "PLANT",
      date: TIE_DAY,
      shift: "day",
      role: "standing",
      status: "printed",
      clock: "07:00:00",
    });

  /* More slips than the old cut, spread over the three statuses and held by
     nobody the register knows: the scope has to refuse them. */
  const statuses = ["printed", "failed", "dry"] as const;
  const big = Array.from({ length: 520 }, (_, i) => {
    const nik = `ZZ7B${String(i).padStart(6, "0")}`;
    made.niks.push(nik);
    return {
      nik,
      date: BIG_DAY,
      shift: "day" as const,
      ip,
      /* 260 printed, 130 failed, 130 dry. */
      status: statuses[i % 4 === 0 || i % 4 === 1 ? 0 : i % 4 === 2 ? 1 : 2]!,
      contentHash: uid(),
      preview: "x",
      fields: {
        at: `${BIG_DAY} 05:${String(i % 60).padStart(2, "0")}:00`,
        seat: null,
        role: "standing",
      },
    };
  });
  for (let i = 0; i < big.length; i += 130)
    await db.insert(schema.tickets).values(big.slice(i, i + 130));
});

afterAll(async () => {
  if (made.niks.length)
    await db
      .delete(schema.tickets)
      .where(inArray(schema.tickets.nik, made.niks));
  if (made.printers.length)
    await db
      .delete(schema.printers)
      .where(inArray(schema.printers.id, made.printers));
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
     it here would take out whichever file runs next. */
});

const RANGE = `on.${DAY1}`;
const BOTH = `between.${DAY1},${DAY2}`;

const request = (query: Record<string, string>, cookie = admin) =>
  app.handle(
    new Request(`http://localhost/tickets?${new URLSearchParams(query)}`, {
      headers: { cookie },
    })
  );

const list = async (query: Record<string, string>, cookie = admin) => {
  const response = await request(query, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as TicketList;
};

/** The fixture's slips on the page, by letter, in the order they came. */
const letters = (body: TicketList) =>
  body.rows.map(
    (r) => Object.entries(SLIP).find(([, nik]) => nik === r.nik)?.[0] ?? r.nik
  );

const idOf = (letter: keyof typeof SLIP) => ids[letter]!;

describe("the shape and the paging", () => {
  test("answers rows, total, page, pageSize and the three counts", async () => {
    const body = await list({ date: `on.${BIG_DAY}` });
    expect(Object.keys(body).sort()).toEqual(
      [
        "dry",
        "failed",
        "page",
        "pageSize",
        "printed",
        "printing",
        "rows",
        "total",
      ].sort()
    );
    expect(body.printing).toBe(env.TICKET_PRINTING);
    expect([body.page, body.pageSize]).toEqual([1, 10]);
  });

  /* The list used to stop at five hundred of the day's ~1,150 slips. */
  test("more than 500 slips on one day page through with the true total", async () => {
    const first = await list({ date: `on.${BIG_DAY}`, pageSize: "100" });
    expect(first.total).toBe(520);
    expect(first.rows).toHaveLength(100);

    const last = await list({
      date: `on.${BIG_DAY}`,
      pageSize: "100",
      page: "6",
    });
    expect(last.total).toBe(520);
    expect(last.rows).toHaveLength(20);

    const seen = new Set<string>();
    for (let page = 1; page <= 6; page++)
      for (const r of (
        await list({
          date: `on.${BIG_DAY}`,
          pageSize: "100",
          page: String(page),
        })
      ).rows)
        seen.add(r.id);
    expect(seen.size).toBe(520);
  });

  test("a page past the end is empty with the true total", async () => {
    const body = await list({ date: `on.${BIG_DAY}`, page: "999" });
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(520);
    expect(body.page).toBe(999);
  });

  /* `?page=1e15` is a whole number to the validator but an OFFSET the database
     cannot take: it used to be a 500. */
  test("an absurd page is an empty page with the true total, not a 500", async () => {
    for (const absurd of ["1e15", "1e17", "1e300", "9007199254740991"]) {
      const body = await list({ date: `on.${BIG_DAY}`, page: absurd });
      expect(body.rows).toEqual([]);
      expect(body.total).toBe(520);
      expect([body.printed, body.failed, body.dry]).toEqual([260, 130, 130]);
    }
  });

  test("there is no unbounded mode: ten rows by default, a hundred at most", async () => {
    expect((await list({ date: `on.${BIG_DAY}` })).rows).toHaveLength(10);
    expect(
      (await request({ date: `on.${BIG_DAY}`, pageSize: "1000" })).status
    ).toBe(422);
  });

  /* The counts answer "how many in this filtered set", so turning the page
     must not move them. */
  test("the three counts cover the whole filtered set, not the page", async () => {
    const page1 = await list({ date: `on.${BIG_DAY}`, pageSize: "5" });
    const page9 = await list({
      date: `on.${BIG_DAY}`,
      pageSize: "5",
      page: "9",
    });
    for (const body of [page1, page9])
      expect([body.printed, body.failed, body.dry]).toEqual([260, 130, 130]);
    expect(page1.rows).toHaveLength(5);

    const failedOnly = await list({
      date: `on.${BIG_DAY}`,
      status: "in.failed",
      pageSize: "5",
    });
    expect([failedOnly.printed, failedOnly.failed, failedOnly.dry]).toEqual([
      0, 130, 0,
    ]);
    expect(failedOnly.total).toBe(130);
  });

  test("a row carries its date, department, shift and kind", async () => {
    const [row] = (await list({ date: RANGE, q: SLIP.B })).rows;
    expect(row).toMatchObject({
      date: DAY1,
      department: `${tag} MINING`,
      shift: "day",
      role: "spare",
      status: "failed",
      at: `${DAY1} 05:30:00`,
    });
  });
});

describe("Tanggal", () => {
  test("one day, or a range of days newest first", async () => {
    expect(letters(await list({ date: RANGE }))).toEqual(["B", "C", "A"]);
    expect(letters(await list({ date: `on.${DAY2}` }))).toEqual(["E", "D"]);
    const both = await list({ date: BOTH });
    expect(letters(both)).toEqual(["E", "D", "B", "C", "A"]);
    expect(both.total).toBe(5);
    expect(both.rows.map((r) => r.date)).toEqual([
      DAY2,
      DAY2,
      DAY1,
      DAY1,
      DAY1,
    ]);
  });

  test("a range that is reversed or over 62 days is refused, not read as today", async () => {
    for (const date of [
      `between.${DAY2},${DAY1}`,
      "between.1998-01-01,1998-04-02",
    ]) {
      const response = await request({ date });
      expect(response.status).toBe(422);
      expect(((await response.json()) as { code: string }).code).toBe(
        "invalid_range"
      );
    }
  });

  /* The one clock-dependent check: the bare list is today, by the site's
     clock, whatever the browser says. */
  test("with no Tanggal the list is today's", async () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const nik = "ZZ7TODAY01";
    await slip({
      nik,
      name: "Hari Ini",
      department: "PLANT",
      date: today,
      shift: "day",
      status: "printed",
      clock: "05:00:00",
    });
    const bare = await list({ q: nik });
    expect(bare.rows.map((r) => r.nik)).toEqual([nik]);
    expect((await list({ q: nik, date: "today" })).total).toBe(1);
    expect((await list({ q: nik, date: "yesterday" })).total).toBe(0);
    expect((await list({ q: nik, date: RANGE })).total).toBe(0);
  });
});

describe("search and filters", () => {
  test("the search matches a name or a NIK", async () => {
    expect(letters(await list({ date: BOTH, q: "Candra" }))).toEqual(["C"]);
    expect(letters(await list({ date: BOTH, q: "70000001" }))).toEqual(["A"]);
    expect(letters(await list({ date: BOTH, q: "nobody" }))).toEqual([]);
  });

  test("a search means its characters literally", async () => {
    expect((await list({ date: BOTH, q: "%" })).total).toBe(0);
  });

  test("Departemen, any of and none of", async () => {
    const mining = await department("MINING");
    const plant = await department("PLANT");
    expect(
      letters(await list({ date: BOTH, department: `in.${mining}` }))
    ).toEqual(["D", "B", "A"]);
    expect(
      letters(await list({ date: BOTH, department: `in.${mining},${plant}` }))
    ).toEqual(["E", "D", "B", "C", "A"]);
    expect(
      letters(await list({ date: BOTH, department: `notin.${mining}` }))
    ).toEqual(["E", "C"]);
  });

  test("Tipe, any of, none of and empty", async () => {
    expect(letters(await list({ date: BOTH, role: "in.spare" }))).toEqual([
      "E",
      "B",
    ]);
    expect(letters(await list({ date: BOTH, role: "notin.spare" }))).toEqual([
      "D",
      "C",
      "A",
    ]);
    /* Slips printed before the line existed. `notin` keeps them: they are
       not spares. */
    expect(letters(await list({ date: BOTH, role: "empty" }))).toEqual(["D"]);
    expect(letters(await list({ date: BOTH, role: "notempty" }))).toEqual([
      "E",
      "B",
      "C",
      "A",
    ]);
  });

  test("Shift, any of and none of", async () => {
    expect(letters(await list({ date: BOTH, shift: "in.night" }))).toEqual([
      "E",
      "C",
    ]);
    expect(letters(await list({ date: BOTH, shift: "notin.night" }))).toEqual([
      "D",
      "B",
      "A",
    ]);
  });

  test("Status, any of and none of", async () => {
    expect(letters(await list({ date: BOTH, status: "in.failed" }))).toEqual([
      "E",
      "B",
    ]);
    expect(
      letters(await list({ date: BOTH, status: "in.dry,printed" }))
    ).toEqual(["D", "C", "A"]);
    expect(letters(await list({ date: BOTH, status: "notin.failed" }))).toEqual(
      ["D", "C", "A"]
    );
  });

  test("Printer, any of and none of; none of keeps a slip with no printer", async () => {
    expect(
      letters(await list({ date: BOTH, printer: `in.${printerIds.P1}` }))
    ).toEqual(["D", "A"]);
    expect(
      letters(await list({ date: BOTH, printer: `notin.${printerIds.P1}` }))
    ).toEqual(["E", "B", "C"]);
  });

  test("filters on different fields combine with AND", async () => {
    const mining = await department("MINING");
    expect(
      letters(
        await list({
          date: BOTH,
          department: `in.${mining}`,
          role: "in.standing",
          status: "in.printed",
        })
      )
    ).toEqual(["A"]);
  });

  test("a malformed or unknown value is ignored, not an error", async () => {
    const all = await list({ date: BOTH });
    const queries: Record<string, string>[] = [
      { status: "in.bogus" },
      { department: "in.not-a-uuid" },
      { shift: "nonsense" },
      { printer: "empty" },
      { role: "in." },
    ];
    for (const query of queries)
      expect((await list({ date: BOTH, ...query })).total).toBe(all.total);
  });

  test("the counts follow the filters, not the day", async () => {
    const mining = await department("MINING");
    const body = await list({ date: BOTH, department: `in.${mining}` });
    expect([body.printed, body.failed, body.dry]).toEqual([2, 1, 0]);
    expect(body.total).toBe(3);
  });
});

describe("the order", () => {
  /* Day newest first, then failed, dry, printed, then the newest tap. */
  test("the default is day, then failed, dry, printed, then the newest tap", async () => {
    expect(letters(await list({ date: BOTH }))).toEqual([
      "E",
      "D",
      "B",
      "C",
      "A",
    ]);
  });

  test("Jam sorts by the tap time, either way", async () => {
    expect(letters(await list({ date: BOTH, sort: "at.desc" }))).toEqual([
      "E",
      "D",
      "C",
      "B",
      "A",
    ]);
    expect(letters(await list({ date: BOTH, sort: "at.asc" }))).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
    ]);
  });

  test("a malformed or unknown sort is the default order", async () => {
    for (const sort of ["at", "at.up", "name.asc", "status.desc"])
      expect(letters(await list({ date: BOTH, sort }))).toEqual([
        "E",
        "D",
        "B",
        "C",
        "A",
      ]);
  });

  test("equal slips come in the same order every time, by id", async () => {
    const expected = [ids.T1!, ids.T2!].sort();
    const sorts: Record<string, string>[] = [
      {},
      { sort: "at.desc" },
      { sort: "at.asc" },
    ];
    for (const sort of sorts)
      for (let i = 0; i < 2; i++)
        expect(
          (await list({ date: `on.${TIE_DAY}`, ...sort })).rows.map((r) => r.id)
        ).toEqual(expected);
  });

  test("a page boundary never repeats or drops a slip", async () => {
    const seen: string[] = [];
    for (const page of ["1", "2", "3"])
      seen.push(
        ...(await list({ date: BOTH, pageSize: "2", page })).rows.map(
          (r) => r.id
        )
      );
    expect(seen).toEqual((await list({ date: BOTH })).rows.map((r) => r.id));
  });
});

describe("a slip printed before the kind was on it", () => {
  /* `fields` has no `role` key on those, and guessing one would put a word on
     a reprint that the original paper never carried. */
  test("reports no kind rather than inventing one", async () => {
    const [row] = (await list({ date: BOTH, q: SLIP.D })).rows;
    expect(row!.role).toBeNull();
  });
});

describe("grants", () => {
  test("no session is 401", async () => {
    const response = await app.handle(
      new Request(`http://localhost/tickets?date=${RANGE}`)
    );
    expect(response.status).toBe(401);
  });

  test("an account with no grant on Tiket is 403", async () => {
    const cookie = await makeUser({ mode: null });
    expect((await request({ date: RANGE }, cookie)).status).toBe(403);
  });

  test("view reads the list; reprint is refused without manage", async () => {
    const cookie = await makeUser({ mode: "view" });
    expect((await list({ date: RANGE }, cookie)).total).toBe(3);
    const response = await app.handle(
      new Request(`http://localhost/tickets/${idOf("A")}/reprint`, {
        method: "POST",
        headers: { cookie },
      })
    );
    expect(response.status).toBe(403);
  });
});

/*
 * Tiket used to answer every caller for every department. Scope is a where
 * clause on the page, the total and the counts alike, and fails closed: a slip
 * whose NIK the register does not hold belongs to nobody but an `all` caller.
 */
describe("scope", () => {
  /* The Printer pill's choices: a holder of Tiket view alone needs no grant
     on the printer registry to read them. */
  test("an account with Tiket view only reads the printer choices", async () => {
    const cookie = await makeUser({ mode: "view" });
    const response = await app.handle(
      new Request("http://localhost/tickets/printers", { headers: { cookie } })
    );
    expect(response.status).toBe(200);
    expect(Array.isArray(await response.json())).toBe(true);
  });

  test("an account with no grant on Tiket is refused the printer choices", async () => {
    const cookie = await makeUser({ mode: null });
    const response = await app.handle(
      new Request("http://localhost/tickets/printers", { headers: { cookie } })
    );
    expect(response.status).toBe(403);
  });

  /* The Printer pill filters `tickets.printer_id` for any slip, so its choices
     include a printer switched off since: the reprint list stays active-only. */
  test("the printer filter's choices include a switched-off printer, for Tiket view only", async () => {
    const [off] = await db
      .insert(schema.printers)
      .values({ name: `${tag} PILL MATI`, ip: "203.0.113.180", active: false })
      .returning({ id: schema.printers.id });
    made.printers.push(off!.id);
    const cookie = await makeUser({ mode: "view" });
    const options = async () => {
      const response = await app.handle(
        new Request("http://localhost/tickets/printers/options", {
          headers: { cookie },
        })
      );
      expect(response.status).toBe(200);
      return (await response.json()) as { id: string; name: string }[];
    };
    const choices = await options();
    expect(choices.map((p) => p.id)).toEqual(
      expect.arrayContaining([off!.id, printerIds.P1, printerIds.P2])
    );
    expect(choices.find((p) => p.id === off!.id)).toEqual({
      id: off!.id,
      name: `${tag} PILL MATI`,
    });
    expect(choices.map((p) => p.name)).toEqual(
      [...choices.map((p) => p.name)].sort((a, b) => a.localeCompare(b))
    );

    // The reprint dialog's list is still the active ones.
    const active = await app.handle(
      new Request("http://localhost/tickets/printers", { headers: { cookie } })
    );
    expect(
      ((await active.json()) as { id: string }[]).map((p) => p.id)
    ).not.toContain(off!.id);
  });

  test("an account with no grant on Tiket is refused the printer filter's choices", async () => {
    const cookie = await makeUser({ mode: null });
    const response = await app.handle(
      new Request("http://localhost/tickets/printers/options", {
        headers: { cookie },
      })
    );
    expect(response.status).toBe(403);
    const anonymous = await app.handle(
      new Request("http://localhost/tickets/printers/options")
    );
    expect(anonymous.status).toBe(401);
  });

  test("a department-scoped account sees its department's slips on the page, the total and the counts", async () => {
    const cookie = await makeUser({ scope: "dept", nik: SLIP.A, mode: "view" });
    const body = await list({ date: BOTH }, cookie);
    expect(letters(body)).toEqual(["D", "B", "A"]);
    expect(body.total).toBe(3);
    expect([body.printed, body.failed, body.dry]).toEqual([2, 1, 0]);
  });

  test("it never sees another department, even when it asks for it", async () => {
    const cookie = await makeUser({ scope: "dept", nik: SLIP.A, mode: "view" });
    const plant = await department("PLANT");
    const body = await list({ date: BOTH, department: `in.${plant}` }, cookie);
    expect(body.rows).toEqual([]);
    expect(body.total).toBe(0);
    expect([body.printed, body.failed, body.dry]).toEqual([0, 0, 0]);
  });

  test("slips of NIKs the register does not hold are refused to it, however many", async () => {
    const cookie = await makeUser({ scope: "dept", nik: SLIP.A, mode: "view" });
    const body = await list({ date: `on.${BIG_DAY}` }, cookie);
    expect(body.total).toBe(0);
    expect(body.rows).toEqual([]);
    expect(body.failed).toBe(0);
  });

  test("a self-scoped account sees its own slip only", async () => {
    const cookie = await makeUser({ scope: "self", nik: SLIP.C, mode: "view" });
    const body = await list({ date: BOTH }, cookie);
    expect(letters(body)).toEqual(["C"]);
    expect([body.total, body.dry]).toEqual([1, 1]);
  });

  test("an account with no NIK, and a scope that is not all, sees nothing", async () => {
    const cookie = await makeUser({ scope: "dept", mode: "view" });
    expect((await list({ date: BOTH }, cookie)).total).toBe(0);
  });

  test("an all-scoped account still sees every department", async () => {
    expect((await list({ date: BOTH })).total).toBe(5);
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
          cookie: admin,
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
    /* The dry slip, which has no printer of its own. */
    const ticket = { id: idOf("C") };

    const response = await call("POST", `/tickets/${ticket.id}/reprint`);

    expect(response.status).toBe(422);
    expect(((await response.json()) as { code: string }).code).toBe(
      env.TICKET_PRINTING ? "no_printer" : "printing_off"
    );
  });

  test("a printer that does not exist is refused by name", async () => {
    /* The dry slip, which has no printer of its own. */
    const ticket = { id: idOf("C") };

    const response = await call("POST", `/tickets/${ticket.id}/reprint`, {
      printerId: crypto.randomUUID(),
    });

    expect(response.status).toBe(422);
    expect(((await response.json()) as { code: string }).code).toBe(
      env.TICKET_PRINTING ? "printer_not_found" : "printing_off"
    );
  });
});
