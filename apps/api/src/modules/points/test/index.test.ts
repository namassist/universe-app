/**
 * Peringkat Operator's route: who may read it, whose points they get, and
 * that a unit-type board sums only that type's shifts.
 *
 * The scope is the thing worth being wrong about, as with the reports: the
 * board carries names, NIKs and a month of attendance, and `admin` and
 * `manajer` read their own department only, whatever the query asks for.
 *
 *   bun --env-file=.env test src/modules/points/test/index.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { and, eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { leaderboardRoutes } from "../index";

const app = new Elysia().use(leaderboardRoutes);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Peringkat ${uid()}`;
const MAY = "from=1998-05-01&to=1998-05-31";

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  unitTypes: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  simperCodes: [] as string[],
  units: [] as string[],
};

let deptA: string, deptB: string, typeDump: string, typeExca: string;
let adi: string, budi: string, citra: string;
/* The licence that obliges its holder to file an FTW. */
let simper: string;
/* `users.nik` is unique: each signed-in person gets their own employee. */
let adiNik: string, budiNik: string;

const get = (path: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );

const master = async (
  table:
    | typeof schema.unitClasses
    | typeof schema.unitModels
    | typeof schema.unitBrands
) => {
  const [row] = await db.select({ id: table.id }).from(table).limit(1);
  return row!.id;
};

async function makeUser(opts: {
  scope: "all" | "dept" | "self";
  grant?: boolean;
  nik?: string;
}) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-peringkat-${uid()}`, name: tag, scope: opts.scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values({
    roleId: role!.id,
    menuSlug: opts.grant === false ? "report" : "leaderboard",
    mode: "view",
  });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      nik: opts.nik ?? null,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

let all: string, deptAdmin: string, selfUser: string, noGrant: string;

type Board = {
  from: string;
  to: string;
  unitType: { id: string; name: string } | null;
  unitTypes: { id: string; name: string }[];
  total: number;
  page: number;
  pageSize: number;
  podium: Board["rows"];
  rows: {
    rank: number;
    employeeId: string;
    name: string;
    total: number;
    shifts: number;
    operated: number;
    stoodDown: number;
    notReady: number;
    department: string | null;
    penalty: number;
    streak: number;
    attended: number;
    sleepAvgMinutes: number | null;
    ftwObliged: boolean;
    units: { code: string; shifts: number }[];
  }[];
};

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [co] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZR${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(co!.id);
  const depts = await db
    .insert(schema.departments)
    .values([
      { name: `${tag} Dept A`, companyId: co!.id },
      { name: `${tag} Dept B`, companyId: co!.id },
    ])
    .returning({ id: schema.departments.id });
  [deptA, deptB] = depts.map((d) => d.id) as [string, string];
  made.departments.push(deptA, deptB);
  const [position] = await db
    .insert(schema.positions)
    .values({
      name: `${tag} Operator`,
      departmentId: deptA,
      fleetAllocation: true,
    })
    .returning({ id: schema.positions.id });
  made.positions.push(position!.id);

  const types = await db
    .insert(schema.unitTypes)
    .values([{ name: `${tag} Dump` }, { name: `${tag} Exca` }])
    .returning({ id: schema.unitTypes.id });
  [typeDump, typeExca] = types.map((t) => t.id) as [string, string];
  made.unitTypes.push(typeDump, typeExca);

  const people = await db
    .insert(schema.employees)
    .values(
      (["Adi", "Budi", "Citra"] as const).map((name, i) => ({
        nik: `98lb${uid()}${i}`,
        name: `${tag} ${name}`,
        companyId: co!.id,
        departmentId: i < 2 ? deptA : deptB,
        positionId: position!.id,
        status: "aktif" as const,
      }))
    )
    .returning({ id: schema.employees.id, nik: schema.employees.nik });
  [adi, budi, citra] = people.map((p) => p.id) as [string, string, string];
  adiNik = people[0]!.nik;
  budiNik = people[1]!.nik;
  made.employees.push(adi, budi, citra);

  const [code] = await db
    .insert(schema.simperCodes)
    .values({ name: `${tag} SIMPER` })
    .returning({ id: schema.simperCodes.id });
  simper = code!.id;
  made.simperCodes.push(simper);
  const [unit] = await db
    .insert(schema.units)
    .values({
      code: `ZZP-${uid()}`,
      classId: await master(schema.unitClasses),
      typeId: typeDump,
      modelId: await master(schema.unitModels),
      brandId: await master(schema.unitBrands),
      simperCodeId: simper,
      ftw: true,
    })
    .returning({ id: schema.units.id });
  made.units.push(unit!.id);
  /* Budi and Citra file; Adi holds no such licence. */
  await db
    .insert(schema.employeeSkills)
    .values(
      [budi, citra].map((employeeId) => ({ employeeId, simperCodeId: simper }))
    );

  const row = (
    employeeId: string,
    departmentId: string,
    date: string,
    unitTypeId: string | null,
    outcome: "operated" | "not-ready" | "stood-down",
    total: number,
    extra: {
      unitCode?: string;
      streak?: number;
      attended?: boolean;
      sleepMinutes?: number | null;
    } = {}
  ) => ({
    date,
    shift: "day" as const,
    employeeId,
    nik: "1",
    name:
      employeeId === adi
        ? `${tag} Adi`
        : employeeId === budi
          ? `${tag} Budi`
          : `${tag} Citra`,
    departmentId,
    unitTypeId,
    unitCode: extra.unitCode ?? null,
    outcome,
    base: outcome === "not-ready" ? -15 : 10,
    onTime: 0,
    sleep: 0,
    streakBonus: 0,
    total,
    streak: extra.streak ?? 1,
    attended: extra.attended ?? true,
    sleepMinutes: extra.sleepMinutes ?? null,
  });
  await db.insert(schema.operatorPoints).values([
    /* Adi drove both types: 15 on dump, 17 on exca — 32 in all. */
    row(adi, deptA, "1998-05-01", typeDump, "operated", 15, {
      unitCode: "DT1",
      sleepMinutes: 400,
    }),
    row(adi, deptA, "1998-05-02", typeExca, "operated", 17, {
      unitCode: "EX1",
      streak: 2,
      sleepMinutes: 300,
    }),
    /* Outside the month: never summed. */
    row(adi, deptA, "1998-06-01", typeDump, "operated", 100),
    /* Not ready against his standing dump: no tap, no reading, run reset. */
    row(budi, deptA, "1998-05-01", typeDump, "not-ready", -15, {
      unitCode: "DT2",
      streak: 0,
      attended: false,
    }),
    row(budi, deptA, "1998-05-02", typeDump, "operated", 15, {
      unitCode: "DT2",
      sleepMinutes: 360,
    }),
    /* A spare's stand-down: no seat, no standing unit, so stored untyped. */
    row(budi, deptA, "1998-05-03", null, "stood-down", 25, {
      streak: 2,
      sleepMinutes: 420,
    }),
    row(citra, deptB, "1998-05-01", typeDump, "operated", 25, {
      unitCode: "DT1",
    }),
  ]);

  all = await makeUser({ scope: "all" });
  deptAdmin = await makeUser({ scope: "dept", nik: adiNik });
  selfUser = await makeUser({ scope: "self", nik: budiNik });
  noGrant = await makeUser({ scope: "all", grant: false });
});

afterAll(async () => {
  await db
    .delete(schema.operatorPoints)
    .where(inArray(schema.operatorPoints.employeeId, made.employees));
  await db
    .delete(schema.employees)
    .where(inArray(schema.employees.id, made.employees));
  await db.delete(schema.units).where(inArray(schema.units.id, made.units));
  await db
    .delete(schema.simperCodes)
    .where(inArray(schema.simperCodes.id, made.simperCodes));
  await db
    .delete(schema.unitTypes)
    .where(inArray(schema.unitTypes.id, made.unitTypes));
  await db
    .delete(schema.positions)
    .where(inArray(schema.positions.id, made.positions));
  await db
    .delete(schema.departments)
    .where(inArray(schema.departments.id, made.departments));
  await db
    .delete(schema.companies)
    .where(inArray(schema.companies.id, made.companies));
  await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  for (const id of made.roles)
    await db.delete(schema.roles).where(eq(schema.roles.id, id));
});

const path = (query: string) => `/leaderboard?${MAY}${query}`;

describe("who may read it", () => {
  test("no session, no grant, and a self-scoped role are all refused", async () => {
    expect((await get(path(""))).status).toBe(401);
    expect((await get(path(""), noGrant)).status).toBe(403);
    expect((await get(path(""), selfUser)).status).toBe(403);
  });

  test("a period that cannot be read is refused before anything is", async () => {
    const status = async (query: string) =>
      (await get(`/leaderboard?${query}`, all)).status;
    expect(await status("from=1998-05-01&to=1998-13-01")).toBe(422);
    /* Postgres has no year 0: refused here rather than a 500 from the query. */
    expect(await status("from=0000-01-01&to=0000-01-31")).toBe(422);
    expect(await status("from=1998-02-30&to=1998-03-05")).toBe(422);
    expect(await status("from=1998-05-31&to=1998-05-01")).toBe(422);
    expect(await status("from=1998-01-01&to=1999-12-31")).toBe(422);
    /* One end alone is not a period. */
    expect(await status("from=1998-05-01")).toBe(422);
  });
});

describe("the site's board", () => {
  test("every unit type summed, ranked by total", async () => {
    const res = await get(path(""), all);
    expect(res.status).toBe(200);
    const board = (await res.json()) as Board;
    const ours = board.rows.filter((r) =>
      made.employees.includes(r.employeeId)
    );
    /* Budi and Citra tie on 25; his streak is 2 to her 1. */
    expect(ours.map((r) => [r.name.replace(`${tag} `, ""), r.total])).toEqual([
      ["Adi", 32],
      ["Budi", 25],
      ["Citra", 25],
    ]);
    expect(ours.find((r) => r.employeeId === budi)).toMatchObject({
      shifts: 3,
      operated: 1,
      stoodDown: 1,
      notReady: 1,
    });
    expect(board.unitTypes.map((t) => t.id)).toEqual(
      expect.arrayContaining([typeDump, typeExca])
    );
  });

  test("a unit type's board sums only shifts on that type", async () => {
    const board = (await (
      await get(path(`&unitType=${typeDump}`), all)
    ).json()) as Board;
    const ours = board.rows.filter((r) =>
      made.employees.includes(r.employeeId)
    );
    expect(ours.map((r) => [r.name.replace(`${tag} `, ""), r.total])).toEqual([
      ["Budi", 25],
      ["Citra", 25],
      ["Adi", 15],
    ]);
    expect(board.unitType).toEqual({ id: typeDump, name: `${tag} Dump` });
  });

  test("a shift with no unit counts on the type operated most that month", async () => {
    /* Budi's untyped stand-down is on the dump board (above) and nowhere
       else; Adi's exca shift is the exca board's whole answer. */
    const board = (await (
      await get(path(`&unitType=${typeExca}`), all)
    ).json()) as Board;
    const ours = board.rows.filter((r) =>
      made.employees.includes(r.employeeId)
    );
    expect(ours.map((r) => [r.name.replace(`${tag} `, ""), r.total])).toEqual([
      ["Adi", 17],
    ]);
  });

  test("the type operated most counts operated shifts, not not-ready ones", async () => {
    /* July: Citra drove a dump once and was not ready twice against an exca
       she was planned on. Her stand-down is a dump shift, not an exca one. */
    const shift = (
      date: string,
      unitTypeId: string | null,
      outcome: "operated" | "not-ready" | "stood-down",
      total: number
    ) => ({
      date,
      shift: "day" as const,
      employeeId: citra,
      nik: "1",
      name: `${tag} Citra`,
      departmentId: deptB,
      unitTypeId,
      unitCode: null,
      outcome,
      base: total < 0 ? -15 : 10,
      onTime: 0,
      sleep: 0,
      streakBonus: 0,
      total,
      streak: total < 0 ? 0 : 1,
    });
    await db
      .insert(schema.operatorPoints)
      .values([
        shift("1998-07-01", typeDump, "operated", 25),
        shift("1998-07-02", typeExca, "not-ready", -15),
        shift("1998-07-03", typeExca, "not-ready", -15),
        shift("1998-07-04", null, "stood-down", 25),
      ]);
    const july = async (type: string) => {
      const board = (await (
        await get(
          `/leaderboard?from=1998-07-01&to=1998-07-31&unitType=${type}`,
          all
        )
      ).json()) as Board;
      return board.rows.find((r) => r.employeeId === citra);
    };
    expect(await july(typeDump)).toMatchObject({ total: 50, stoodDown: 1 });
    expect(await july(typeExca)).toMatchObject({ total: -30, stoodDown: 0 });
  });
});

describe("the columns", () => {
  const find = async (query: string, employeeId: string) => {
    const board = (await (await get(path(query), all)).json()) as Board;
    return board.rows.find((r) => r.employeeId === employeeId);
  };

  test("the site's board: department, penalty, streak, attendance, sleep", async () => {
    expect(await find("", budi)).toMatchObject({
      department: `${tag} Dept A`,
      shifts: 3,
      operated: 1,
      penalty: -15,
      /* The run his last shift in the period ended on. */
      streak: 2,
      attended: 2,
      /* 360 and 420; the not-ready shift had no reading and is left out. */
      sleepAvgMinutes: 390,
      units: [{ code: "DT2", shifts: 1 }],
    });
    /* No reading at all: no average, rather than zero hours. */
    expect(await find("", citra)).toMatchObject({
      ftwObliged: true,
      sleepAvgMinutes: null,
    });
  });

  test("the units are the ones operated, on this board's type only", async () => {
    expect((await find("", adi))?.units).toEqual([
      { code: "DT1", shifts: 1 },
      { code: "EX1", shifts: 1 },
    ]);
    expect(await find(`&unitType=${typeDump}`, adi)).toMatchObject({
      units: [{ code: "DT1", shifts: 1 }],
      /* Operated on this type, out of every rostered shift he had. */
      operated: 1,
      shifts: 2,
    });
  });

  test("a week reads only its own days", async () => {
    const board = (await (
      await get("/leaderboard?from=1998-05-01&to=1998-05-02", all)
    ).json()) as Board;
    expect(board).toMatchObject({ from: "1998-05-01", to: "1998-05-02" });
    expect(board.rows.find((r) => r.employeeId === budi)).toMatchObject({
      total: 0,
      shifts: 2,
      stoodDown: 0,
      streak: 1,
    });
  });
});

describe("a tie on points", () => {
  const SEPTEMBER = "from=1998-09-01&to=1998-09-30";
  const tied = new Map<string, string>();

  /* Four people on 25 points, each with one dump shift. Anto sleeps longest
     and is named first, but holds no licence that asks for an FTW. */
  const PEOPLE = [
    { name: "Anto", streak: 2, sleepMinutes: 600, licensed: false },
    { name: "Bayu", streak: 2, sleepMinutes: 420, licensed: true },
    { name: "Chandra", streak: 2, sleepMinutes: 500, licensed: true },
    { name: "Dodi", streak: 3, sleepMinutes: 300, licensed: true },
  ];

  beforeAll(async () => {
    const [company] = made.companies;
    for (const [i, person] of PEOPLE.entries()) {
      const [row] = await db
        .insert(schema.employees)
        .values({
          nik: `98lt${uid()}${i}`,
          name: `${tag} ${person.name}`,
          companyId: company!,
          departmentId: deptA,
          positionId: made.positions[0]!,
          status: "aktif",
        })
        .returning({ id: schema.employees.id });
      made.employees.push(row!.id);
      tied.set(row!.id, person.name);
      if (person.licensed)
        await db
          .insert(schema.employeeSkills)
          .values({ employeeId: row!.id, simperCodeId: simper });
      await db.insert(schema.operatorPoints).values({
        date: "1998-09-01",
        shift: "day",
        employeeId: row!.id,
        nik: "1",
        name: `${tag} ${person.name}`,
        departmentId: deptA,
        unitTypeId: typeDump,
        outcome: "operated",
        base: 25,
        onTime: 0,
        sleep: 0,
        streakBonus: 0,
        total: 25,
        streak: person.streak,
        attended: true,
        sleepMinutes: person.sleepMinutes,
      });
    }
  });

  const standings = async (query: string) => {
    const res = await get(`/leaderboard?${SEPTEMBER}${query}`, all);
    expect(res.status).toBe(200);
    const leaderboard = (await res.json()) as Board;
    return leaderboard.rows
      .filter((r) => tied.has(r.employeeId))
      .map((r) => [
        r.rank,
        tied.get(r.employeeId),
        r.ftwObliged,
        r.sleepAvgMinutes,
      ]);
  };

  const EXPECTED = [
    [1, "Dodi", true, 300],
    [2, "Chandra", true, 500],
    [3, "Bayu", true, 420],
    [4, "Anto", false, null],
  ];

  test("split by streak, then by the sleep of those who owe an FTW", async () => {
    expect(await standings("")).toEqual(EXPECTED);
  });

  test("the same rule on a unit type's leaderboard", async () => {
    expect(await standings(`&unitType=${typeDump}`)).toEqual(EXPECTED);
  });
});

describe("one page of the leaderboard", () => {
  const SEPTEMBER = "from=1998-09-01&to=1998-09-30";
  const read = async (query: string) => {
    const res = await get(`/leaderboard?${SEPTEMBER}${query}`, all);
    expect(res.status).toBe(200);
    return (await res.json()) as Board;
  };
  /* The four tied on points, in the order the rule ranks them. */
  const lines = (rows: Board["rows"]) =>
    rows.map((r) => [r.rank, r.name.replace(`${tag} `, "")]);
  const ALL = [
    [1, "Dodi"],
    [2, "Chandra"],
    [3, "Bayu"],
    [4, "Anto"],
  ];

  test("ten rows from the first page unless asked otherwise", async () => {
    const leaderboard = await read("");
    expect(leaderboard).toMatchObject({ total: 4, page: 1, pageSize: 10 });
    expect(lines(leaderboard.rows)).toEqual(ALL);
  });

  test("each row keeps its rank on whatever page it lands", async () => {
    const second = await read("&page=2&pageSize=3");
    expect(second).toMatchObject({ total: 4, page: 2, pageSize: 3 });
    expect(lines(second.rows)).toEqual([[4, "Anto"]]);
  });

  test("a page past the end has no rows and the true total", async () => {
    const leaderboard = await read("&page=9&pageSize=5");
    expect(leaderboard).toMatchObject({ total: 4, page: 9, rows: [] });
  });

  test("the podium is the leaderboard's first three on every page", async () => {
    for (const query of ["", "&page=2&pageSize=3", "&page=9&q=anto"])
      expect(lines((await read(query)).podium)).toEqual(ALL.slice(0, 3));
  });

  test("a name in any case narrows the rows and moves no rank", async () => {
    const leaderboard = await read("&q=aNTo");
    expect(lines(leaderboard.rows)).toEqual([[4, "Anto"]]);
    expect(leaderboard.total).toBe(1);
    expect(lines(leaderboard.podium)).toEqual(ALL.slice(0, 3));
  });

  test("a run of NIK digits narrows the rows", async () => {
    /* The ledger's NIK as it stood at settling: give one row its own. */
    await db
      .update(schema.operatorPoints)
      .set({ nik: "55019876" })
      .where(
        and(
          eq(schema.operatorPoints.date, "1998-09-01"),
          eq(schema.operatorPoints.name, `${tag} Bayu`)
        )
      );
    const leaderboard = await read("&q=0198");
    expect(lines(leaderboard.rows)).toEqual([[3, "Bayu"]]);
    expect(leaderboard.total).toBe(1);
  });

  test("a search that finds nobody keeps the podium", async () => {
    const leaderboard = await read("&q=nobody-at-all");
    expect(leaderboard).toMatchObject({ total: 0, rows: [] });
    expect(leaderboard.podium).toHaveLength(3);
  });

  test("a unit type with no points here is still named", async () => {
    const leaderboard = await read(`&unitType=${typeExca}`);
    expect(leaderboard.unitType).toEqual({ id: typeExca, name: `${tag} Exca` });
    expect(leaderboard.unitTypes.map((u) => u.id)).toEqual([typeDump]);
    expect(leaderboard).toMatchObject({ total: 0, rows: [], podium: [] });
  });

  test("an id that names no unit type is refused", async () => {
    const res = await get(
      `/leaderboard?${SEPTEMBER}&unitType=${crypto.randomUUID()}`,
      all
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "unit_type_not_found" });
  });

  test("a unit type that is no id is read as every type", async () => {
    const leaderboard = await read("&unitType=dump");
    expect(leaderboard.unitType).toBeNull();
    expect(leaderboard.total).toBe(4);
  });
});

describe("departments define the leaderboard", () => {
  const OCTOBER = "from=1998-10-01&to=1998-10-31";
  let deptC: string, deptD: string;
  /* Eko moved from A to B mid-month; the others stayed put. */
  const moved = new Map<string, string>();

  beforeAll(async () => {
    const [company] = made.companies;
    const more = await db
      .insert(schema.departments)
      .values([
        { name: `${tag} Dept C`, companyId: company! },
        { name: `${tag} Dept D`, companyId: company! },
      ])
      .returning({ id: schema.departments.id });
    [deptC, deptD] = more.map((d) => d.id) as [string, string];
    made.departments.push(deptC, deptD);

    const person = async (name: string, departmentId: string) => {
      const [row] = await db
        .insert(schema.employees)
        .values({
          nik: `98ld${uid()}`,
          name: `${tag} ${name}`,
          companyId: company!,
          departmentId,
          positionId: made.positions[0]!,
          status: "aktif",
        })
        .returning({ id: schema.employees.id });
      made.employees.push(row!.id);
      moved.set(row!.id, name);
      await db
        .insert(schema.employeeSkills)
        .values({ employeeId: row!.id, simperCodeId: simper });
      return row!.id;
    };
    const eko = await person("Eko", deptB);
    const fani = await person("Fani", deptA);
    const gita = await person("Gita", deptB);
    const hadi = await person("Hadi", deptC);

    const shift = (
      employeeId: string,
      departmentId: string,
      date: string,
      total: number,
      extra: {
        unitTypeId?: string;
        unitCode?: string;
        streak?: number;
        sleepMinutes?: number;
      } = {}
    ) => ({
      date,
      shift: "day" as const,
      employeeId,
      nik: "1",
      name: `${tag} ${moved.get(employeeId)}`,
      departmentId,
      unitTypeId: extra.unitTypeId ?? typeDump,
      unitCode: extra.unitCode ?? "DT1",
      outcome: "operated" as const,
      base: 10,
      onTime: 0,
      sleep: 0,
      streakBonus: 0,
      total,
      streak: extra.streak ?? 1,
      attended: true,
      sleepMinutes: extra.sleepMinutes ?? null,
    });
    await db.insert(schema.operatorPoints).values([
      shift(eko, deptA, "1998-10-01", 10, { sleepMinutes: 400 }),
      shift(eko, deptA, "1998-10-02", 10, { streak: 2, sleepMinutes: 420 }),
      shift(eko, deptB, "1998-10-03", 30, {
        unitCode: "DT2",
        streak: 3,
        sleepMinutes: 300,
      }),
      shift(fani, deptA, "1998-10-01", 25),
      shift(gita, deptB, "1998-10-01", 40),
      shift(hadi, deptC, "1998-10-01", 100, {
        unitTypeId: typeExca,
        unitCode: "EX1",
      }),
    ]);
  });

  const read = async (query: string, cookie = all) => {
    const res = await get(`/leaderboard?${OCTOBER}${query}`, cookie);
    expect(res.status).toBe(200);
    return (await res.json()) as Board;
  };
  const lines = (rows: Board["rows"]) =>
    rows.map((r) => [r.rank, r.name.replace(`${tag} `, ""), r.total]);
  const A_AND_B = [
    [1, "Eko", 50],
    [2, "Gita", 40],
    [3, "Fani", 25],
  ];

  test("any of several departments, ranked among themselves", async () => {
    const leaderboard = await read(`&department=in.${deptA},${deptB}`);
    expect(lines(leaderboard.rows)).toEqual(A_AND_B);
    expect(lines(leaderboard.podium)).toEqual(A_AND_B);
    expect(leaderboard.total).toBe(3);
  });

  test("none of several departments, ranked among the rest", async () => {
    const none = await read(`&department=notin.${deptC},${deptD}`);
    expect(lines(none.rows)).toEqual(A_AND_B);
    const rest = await read(`&department=notin.${deptA},${deptB}`);
    expect(lines(rest.rows)).toEqual([[1, "Hadi", 100]]);
  });

  test("somebody who moved counts in each department for its shifts", async () => {
    const eko = async (department: string) => {
      const leaderboard = await read(`&department=in.${department}`);
      return leaderboard.rows.find((r) => r.name === `${tag} Eko`);
    };
    expect(await eko(deptA)).toMatchObject({
      rank: 2,
      total: 20,
      shifts: 2,
      operated: 2,
      attended: 2,
      streak: 2,
      sleepAvgMinutes: 410,
      department: `${tag} Dept A`,
      units: [{ code: "DT1", shifts: 2 }],
    });
    expect(await eko(deptB)).toMatchObject({
      rank: 2,
      total: 30,
      shifts: 1,
      streak: 3,
      sleepAvgMinutes: 300,
      department: `${tag} Dept B`,
      units: [{ code: "DT2", shifts: 1 }],
    });
  });

  test("the tabs are the types of the chosen departments", async () => {
    const leaderboard = await read(
      `&department=in.${deptC}&unitType=${typeDump}`
    );
    expect(leaderboard.unitTypes.map((u) => u.id)).toEqual([typeExca]);
    expect(leaderboard.unitType).toEqual({ id: typeDump, name: `${tag} Dump` });
    expect(leaderboard).toMatchObject({ total: 0, rows: [], podium: [] });
  });

  test("a choice with nobody on it is an empty leaderboard", async () => {
    const leaderboard = await read(`&department=in.${deptD}`);
    expect(leaderboard).toMatchObject({ total: 0, rows: [], podium: [] });
  });

  test("a bare id, as an old link carries it, filters nothing", async () => {
    const leaderboard = await read(`&department=${deptA}`);
    expect(leaderboard.total).toBe(4);
  });

  test("an id that names no department is refused", async () => {
    for (const value of [
      `in.${crypto.randomUUID()}`,
      `notin.${crypto.randomUUID()}`,
      `in.${deptA},${crypto.randomUUID()}`,
      "in.dispatch",
    ]) {
      const res = await get(`/leaderboard?${OCTOBER}&department=${value}`, all);
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({
        code: "department_not_found",
      });
    }
  });

  test("a department-scoped role may name its own", async () => {
    const own = [
      [1, "Fani", 25],
      [2, "Eko", 20],
    ];
    expect(lines((await read("", deptAdmin)).rows)).toEqual(own);
    expect(
      lines((await read(`&department=in.${deptA}`, deptAdmin)).rows)
    ).toEqual(own);
  });

  test("and is refused every other naming, under in and notin", async () => {
    for (const value of [
      `in.${deptB}`,
      `in.${deptA},${deptB}`,
      `notin.${deptB}`,
      `notin.${deptA}`,
      `in.${crypto.randomUUID()}`,
      "notin.dispatch",
    ]) {
      const res = await get(
        `/leaderboard?${OCTOBER}&department=${value}`,
        deptAdmin
      );
      expect([value, res.status]).toEqual([value, 403]);
    }
  });

  test("a self-scoped role reads nothing, whatever it names", async () => {
    const res = await get(
      `/leaderboard?${OCTOBER}&department=in.${deptA}`,
      selfUser
    );
    expect(res.status).toBe(403);
  });
});

describe("a department-scoped role", () => {
  test("reads its own department only", async () => {
    const res = await get(path(""), deptAdmin);
    expect(res.status).toBe(200);
    const board = (await res.json()) as Board;
    expect(board.rows.map((r) => r.employeeId).sort()).toEqual(
      [adi, budi].sort()
    );
  });

  test("asking for another department is refused, not swapped", async () => {
    expect((await get(path(`&department=in.${deptB}`), deptAdmin)).status).toBe(
      403
    );
  });
});

describe("the department filter", () => {
  test("a department-scoped role is offered its own department only", async () => {
    const res = await get("/leaderboard/departments", deptAdmin);
    expect(res.status).toBe(200);
    const list = (await res.json()) as { id: string }[];
    expect(list.map((d) => d.id)).toEqual([deptA]);
  });

  test("needs the leaderboard grant, not the report one", async () => {
    expect((await get("/leaderboard/departments", noGrant)).status).toBe(403);
    expect((await get("/leaderboard/departments", all)).status).toBe(200);
  });
});
