/**
 * The selection lists: `GET /master/:kind/options`, active entries only, slim,
 * unbounded, under the catalogue's own `view` grant (ADR-0012).
 * Needs the test Postgres and Redis:
 *   bun test src/modules/master/test/index.options.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";
import { MASTER_KINDS } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Opsi ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
  positions: [] as string[],
  simper: [] as string[],
};

let companyId = "";
let activeDeptId = "";
let activePositionId = "";
let inactivePositionId = "";
let superAdmin: string;
let deptAdmin: string;
let noGrant: string;
let correctionViewer: string;
let rosterViewer: string;
let attendanceViewer: string;
let tiketViewer: string;
let unitStatusViewer: string;

async function makeUser(scope: "all" | "dept", grants: string[]) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-opt-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  if (grants.length)
    await db.insert(schema.rolePermissions).values(
      grants.map((menuSlug) => ({
        roleId: role!.id,
        menuSlug,
        mode: "view" as const,
      }))
    );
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
  return `${SESSION_COOKIE}=${session.id}`;
}

const get = (path: string, cookie?: string) =>
  app.handle(
    new Request(
      `http://localhost${path}`,
      cookie ? { headers: { cookie } } : {}
    )
  );

/** The choices of an options answer, out of its envelope. */
const choices = async (res: Response): Promise<Record<string, unknown>[]> => {
  expect(res.status).toBe(200);
  return ((await res.json()) as { data: Record<string, unknown>[] }).data;
};

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .insert(schema.companies)
    .values({ name: `${tag} PT`, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  companyId = company!.id;
  made.companies.push(companyId);

  const [dept] = await db
    .insert(schema.departments)
    .values({ name: `${tag} D`, companyId })
    .returning({ id: schema.departments.id });
  activeDeptId = dept!.id;
  made.departments.push(activeDeptId);

  const [pa] = await db
    .insert(schema.positions)
    .values({ name: `${tag} aktif`, departmentId: activeDeptId })
    .returning({ id: schema.positions.id });
  const [pi] = await db
    .insert(schema.positions)
    .values({
      name: `${tag} nonaktif`,
      departmentId: activeDeptId,
      active: false,
    })
    .returning({ id: schema.positions.id });
  activePositionId = pa!.id;
  inactivePositionId = pi!.id;
  made.positions.push(activePositionId, inactivePositionId);

  // Beyond one page's worth of entries, so a silent cap would show.
  const rows = await db
    .insert(schema.simperTypes)
    .values(
      Array.from({ length: 120 }, (_, i) => ({
        name: `${tag} S${i}`,
        description: "uraian simper",
      }))
    )
    .returning({ id: schema.simperTypes.id });
  made.simper.push(...rows.map((r) => r.id));

  superAdmin = await makeUser("all", [...MASTER_KINDS]);
  deptAdmin = await makeUser("dept", [
    "perusahaan",
    "departemen",
    "mess",
    "simper",
    "kode-simper",
    "jabatan",
  ]);
  noGrant = await makeUser("all", ["mess"]);
  correctionViewer = await makeUser("all", ["roster-correction"]);
  rosterViewer = await makeUser("all", ["roster-data"]);
  attendanceViewer = await makeUser("all", ["attendance"]);
  tiketViewer = await makeUser("all", ["tiket"]);
  unitStatusViewer = await makeUser("all", ["unit-status"]);
});

afterAll(async () => {
  if (made.simper.length)
    await db
      .delete(schema.simperTypes)
      .where(inArray(schema.simperTypes.id, made.simper));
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
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("GET /master/:kind/options", () => {
  test("Koreksi Roster's grant opens the Departemen choices and no other catalogue", async () => {
    expect(
      (await get("/master/departemen/options", correctionViewer)).status
    ).toBe(200);
    expect(
      (await get("/master/jabatan/options", correctionViewer)).status
    ).toBe(403);
    expect((await get("/master/mess/options", correctionViewer)).status).toBe(
      403
    );
  });

  test("every catalogue has one", async () => {
    for (const kind of MASTER_KINDS) {
      const res = await get(`/master/${kind}/options`, superAdmin);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        status: 200,
        success: true,
        message: expect.any(String),
        data: expect.any(Array),
      });
    }
  });

  test("answers active entries only", async () => {
    const res = await get("/master/jabatan/options", superAdmin);
    const rows = await choices(res);
    const ids = rows.map((r) => r.id);
    expect(ids).toContain(activePositionId);
    expect(ids).not.toContain(inactivePositionId);
  });

  test("is slim, with the parent's id for Departemen and Jabatan", async () => {
    const positions = await choices(
      await get("/master/jabatan/options", superAdmin)
    );
    const position = positions.find((r) => r.id === activePositionId)!;
    expect(position).toEqual({
      id: activePositionId,
      name: `${tag} aktif`,
      departmentId: activeDeptId,
    });

    const departments = await choices(
      await get("/master/departemen/options", superAdmin)
    );
    expect(departments.find((r) => r.id === activeDeptId)).toEqual({
      id: activeDeptId,
      name: `${tag} D`,
      companyId,
    });

    const simper = await choices(
      await get("/master/simper/options", superAdmin)
    );
    expect(Object.keys(simper[0]!).sort()).toEqual([
      "description",
      "id",
      "name",
    ]);

    const slim = await choices(
      await get("/master/kode-simper/options", superAdmin)
    );
    if (slim.length) expect("description" in slim[0]!).toBe(false);
  });

  test("simper options carry the description for the picker label", async () => {
    const rows = await choices(await get("/master/simper/options", superAdmin));
    expect(rows.find((r) => r.id === made.simper[0])?.description).toBe(
      "uraian simper"
    );
  });

  test("is complete beyond one page's worth of entries", async () => {
    const rows = await choices(await get("/master/simper/options", superAdmin));
    const mine = rows.filter((r) => made.simper.includes(r.id as string));
    expect(mine.length).toBe(120);
  });

  test("no session is 401, no grant is 403", async () => {
    expect((await get("/master/jabatan/options")).status).toBe(401);
    expect((await get("/master/jabatan/options", noGrant)).status).toBe(403);
  });

  test("a dept-scoped Admin reads the catalogues it holds, scope ignored", async () => {
    for (const kind of [
      "perusahaan",
      "departemen",
      "mess",
      "simper",
      "kode-simper",
      "jabatan",
    ]) {
      const res = await get(`/master/${kind}/options`, deptAdmin);
      expect(res.status).toBe(200);
    }
    const rows = await choices(await get("/master/jabatan/options", deptAdmin));
    expect(rows.map((r) => r.id)).toContain(activePositionId);
  });

  test("roster-data view alone opens Departemen and Jabatan, for the roster filters, and nothing else", async () => {
    const res = await get("/master/jabatan/options", rosterViewer);
    expect(res.status).toBe(200);
    const rows = await choices(res);
    expect(rows.map((r) => r.id)).toContain(activePositionId);
    expect((await get("/master/departemen/options", rosterViewer)).status).toBe(
      200
    );
    expect((await get("/master/mess/options", rosterViewer)).status).toBe(403);
  });

  test("attendance view alone opens Departemen, Jabatan and Perusahaan, for Attendance's filters, and nothing else", async () => {
    for (const kind of ["departemen", "jabatan", "perusahaan"])
      expect(
        (await get(`/master/${kind}/options`, attendanceViewer)).status
      ).toBe(200);
    const rows = await choices(
      await get("/master/jabatan/options", attendanceViewer)
    );
    expect(rows.map((r) => r.id)).toContain(activePositionId);
    // The choices are the catalogues' own rows, not just an open door.
    for (const [kind, id] of [
      ["departemen", activeDeptId],
      ["perusahaan", companyId],
    ] as const) {
      const options = await choices(
        await get(`/master/${kind}/options`, attendanceViewer)
      );
      expect(options.map((o) => o.id)).toContain(id);
    }
    expect((await get("/master/mess/options", attendanceViewer)).status).toBe(
      403
    );
    // The lists stay behind their own grants.
    expect((await get("/master/departemen", attendanceViewer)).status).toBe(
      403
    );
  });

  test("tiket view alone opens Departemen, for the Tiket filter, and nothing else", async () => {
    expect((await get("/master/departemen/options", tiketViewer)).status).toBe(
      200
    );
    for (const kind of ["jabatan", "mess", "perusahaan"])
      expect((await get(`/master/${kind}/options`, tiketViewer)).status).toBe(
        403
      );
  });

  test("unit-status view alone opens Jenis and Kelas, for the Status Unit filters, and nothing else", async () => {
    for (const kind of ["jenis-unit", "kelas-unit"])
      expect(
        (await get(`/master/${kind}/options`, unitStatusViewer)).status
      ).toBe(200);
    for (const kind of ["model-unit", "merk-unit", "departemen"])
      expect(
        (await get(`/master/${kind}/options`, unitStatusViewer)).status
      ).toBe(403);
    // The lists stay behind their own grants.
    expect((await get("/master/jenis-unit", unitStatusViewer)).status).toBe(
      403
    );
  });
});
