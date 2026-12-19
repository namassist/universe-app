/**
 * A catalogue lists the entry changed most recently first and its inactive
 * entries last. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/master/test/index.updated-order.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import ExcelJS from "exceljs";
import { inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";
import { XLSX_TYPE } from "../../../libs/mime";

const app = new Elysia().use(errorHandler).use(MasterModule);
const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Urut ${uid()}`;

let cookie = "";
let userId = "";
let roleId = "";
const madeMess: string[] = [];

const send = (method: string, path: string, body?: unknown) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: body
        ? { cookie, "content-type": "application/json" }
        : { cookie },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

/** The ids of this test's own entries, in the order the list returns them. */
async function order() {
  const res = await send(
    "GET",
    `/master/mess?search=${encodeURIComponent(tag)}&perPage=100`
  );
  const { data } = (await res.json()) as { data: { data: { id: string }[] } };
  return data.data.map((r) => r.id).filter((id) => madeMess.includes(id));
}

/** Creates an entry through the route and answers its id, read back by name. */
async function make(name: string) {
  const full = `${tag} ${name}`;
  const res = await send("POST", "/master/mess", { name: full });
  expect(res.status).toBe(201);
  const list = await send(
    "GET",
    `/master/mess?search=${encodeURIComponent(full)}&perPage=100`
  );
  const { data } = (await list.json()) as {
    data: { data: { id: string; name: string }[] };
  };
  const id = data.data.find((r) => r.name === full)!.id;
  madeMess.push(id);
  return id;
}

const pause = () => new Promise((r) => setTimeout(r, 15));

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-urut-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  roleId = role!.id;
  await db
    .insert(schema.rolePermissions)
    .values({ roleId, menuSlug: "mess", mode: "manage" });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  userId = user!.id;
  const session = await createSession("user", userId, "cookie");
  cookie = `${SESSION_COOKIE}=${session.id}`;
});

afterAll(async () => {
  if (madeMess.length)
    await db.delete(schema.mess).where(inArray(schema.mess.id, madeMess));
  await db.delete(schema.users).where(inArray(schema.users.id, [userId]));
  await db.delete(schema.roles).where(inArray(schema.roles.id, [roleId]));
});

describe("catalogue order", () => {
  test("a new entry is on top, an edit moves an entry back to the top", async () => {
    const a = await make("a");
    await pause();
    const b = await make("b");
    expect(await order()).toEqual([b, a]);
    await pause();
    await send("PATCH", `/master/mess/${a}`, { name: `${tag} a2` });
    expect(await order()).toEqual([a, b]);
  });

  test("a toggle counts as a change, and an inactive entry sinks below the active ones", async () => {
    const [b, a] = (await order()).reverse();
    await pause();
    await send("PATCH", `/master/mess/${a}`, { active: false });
    // `a` was changed last but is inactive: it goes last.
    expect(await order()).toEqual([b!, a!]);
    await pause();
    await send("PATCH", `/master/mess/${a}`, { active: true });
    expect(await order()).toEqual([a!, b!]);
  });

  test("a PATCH that sets the stored values does not move the entry", async () => {
    const a = await make("same");
    await pause();
    const b = await make("fresher");
    await pause();
    expect((await order()).slice(0, 2)).toEqual([b, a]);
    const res = await send("PATCH", `/master/mess/${a}`, {
      name: `${tag} same`,
      active: true,
    });
    expect(res.status).toBe(200);
    expect((await order()).slice(0, 2)).toEqual([b, a]);
  });

  test("an import that updates an existing entry moves it to the top", async () => {
    const ids = await order();
    const last = ids[1]!;
    // Inactive, so it sits last; the import reactivates it.
    await send("PATCH", `/master/mess/${last}`, { active: false });
    const { data } = (await (
      await send(
        "GET",
        `/master/mess?search=${encodeURIComponent(tag)}&perPage=100`
      )
    ).json()) as { data: { data: { id: string; name: string }[] } };
    const name = data.data.find((r) => r.id === last)!.name;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("mess");
    ws.addRow(["nama", "aktif"]);
    ws.addRow([name, "ya"]);
    const form = new FormData();
    form.append(
      "file",
      new File([await wb.xlsx.writeBuffer()], "mess.xlsx", {
        type: XLSX_TYPE,
      })
    );
    await pause();
    const res = await app.handle(
      new Request("http://localhost/master/mess/import", {
        method: "POST",
        headers: { cookie },
        body: form,
      })
    );
    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as { data: { updated: number } }).data.updated
    ).toBe(1);
    expect((await order())[0]).toBe(last);
  });

  test("entries never changed are ordered by their created time (backfill)", async () => {
    const t0 = new Date("2020-01-01T00:00:00Z");
    const t1 = new Date("2020-06-01T00:00:00Z");
    const rows = await db
      .insert(schema.mess)
      .values([
        { name: `${tag} old`, createdAt: t0, updatedAt: t0 },
        { name: `${tag} newer`, createdAt: t1, updatedAt: t1 },
      ])
      .returning({ id: schema.mess.id, name: schema.mess.name });
    madeMess.push(...rows.map((r) => r.id));
    const newer = rows.find((r) => r.name.endsWith("newer"))!.id;
    const old = rows.find((r) => r.name.endsWith("old"))!.id;
    const got = await order();
    expect(got.indexOf(newer)).toBeLessThan(got.indexOf(old));
  });
});
