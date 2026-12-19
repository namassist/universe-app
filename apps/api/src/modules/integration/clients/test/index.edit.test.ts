/**
 * Editing one integration client over HTTP (#314): the admin widening or
 * narrowing a live token. What must hold: the answer is `data: null` (the
 * detail route reads the client back); the token is kept; only what is sent
 * changes, and an edit that changes nothing writes and stamps nothing, so the
 * list order does not move; a revoked client stays dead; the dates are judged
 * only when sent; no body field reaches a privilege column; and each edit that
 * changes something is one `@logger` line that never holds the token.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import type { AccessMode, MenuSlug } from "@universe/contracts";
import { logger } from "@logger";
import { localDate, mintToken } from "@utils";

import { createSession, SESSION_COOKIE } from "../../../auth/service";
import { db, schema } from "../../../../db/index";
import { redis } from "../../../../libs/redis";
import { errorHandler } from "../../../../plugins/error-handler";
import { ClientsModule } from "../index";

const app = new Elysia().use(errorHandler).use(ClientsModule);
const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Ubah ${uid()}`;
const made = { users: [] as string[], roles: [] as string[] };

type Client = {
  id: string;
  name: string;
  scopes: string[];
  allowedIps: string[];
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
};
type Refusal = {
  status: number;
  success: boolean;
  code: string;
  errors?: { field: string; message: string }[];
  data?: null;
};
type Seeded = { id: string; name: string; token: string; hash: string };

async function makeUser(grants: { menu: MenuSlug; mode: AccessMode }[]) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-ubah-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values(
    grants.map((g) => ({
      roleId: role!.id,
      menuSlug: g.menu,
      mode: g.mode,
    }))
  );
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: `${tag} admin`,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return { id: user!.id, cookie: `${SESSION_COOKIE}=${session.id}` };
}

const send = (
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown
) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        ...headers,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  );

let manager = { id: "", cookie: "" };
let viewer = { id: "", cookie: "" };
let outsider = { id: "", cookie: "" };

const today = () => localDate(new Date());
const dayOffset = (days: number) =>
  localDate(new Date(Date.now() + days * 86_400_000));

/** A client straight in the table, so its dates, stamps and token are exact. */
async function seed(values: Partial<typeof ic.$inferInsert> = {}) {
  const minted = mintToken();
  const [row] = await db
    .insert(ic)
    .values({
      name: `${tag} ${uid()}`,
      tokenHash: minted.hash,
      tokenPrefix: minted.prefix,
      scopes: ["employees:read"],
      allowedIps: [],
      validFrom: today(),
      createdBy: manager.id,
      ...values,
    })
    .returning({ id: ic.id, name: ic.name });
  return {
    id: row!.id,
    name: row!.name,
    token: minted.token,
    hash: minted.hash,
  } satisfies Seeded;
}

const patch = (id: string, body: unknown, who = manager) =>
  send("PATCH", `/integration-clients/${id}`, { cookie: who.cookie }, body);
const detail = async (id: string) =>
  (
    (await (
      await send("GET", `/integration-clients/${id}`, {
        cookie: manager.cookie,
      })
    ).json()) as { data: Client }
  ).data;
const rowOf = async (id: string) =>
  (await db.select().from(ic).where(eq(ic.id, id)))[0]!;
const refusal = async (response: Response) =>
  (await response.json()) as Refusal;
const ok = async (id: string, body: unknown) => {
  const response = await patch(id, body);
  expect(response.status).toBe(200);
  return response;
};

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  manager = await makeUser([{ menu: "integrations", mode: "manage" }]);
  viewer = await makeUser([{ menu: "integrations", mode: "view" }]);
  outsider = await makeUser([{ menu: "employees", mode: "manage" }]);
});

afterAll(async () => {
  if (made.users.length) {
    await db.delete(ic).where(inArray(ic.createdBy, made.users));
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  }
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("the answer and who may edit", () => {
  test("200 with no data, in the envelope", async () => {
    const client = await seed();
    const response = await ok(client.id, { name: `${tag} Baru` });
    expect(await response.json()).toMatchObject({
      status: 200,
      success: true,
      data: null,
    });
    expect((await detail(client.id)).name).toBe(`${tag} Baru`);
  });

  test("view and someone without the menu are refused, and nothing changes", async () => {
    const client = await seed();
    for (const who of [viewer, outsider])
      expect((await patch(client.id, { name: `${tag} x` }, who)).status).toBe(
        403
      );
    expect((await rowOf(client.id)).name).toBe(client.name);
  });

  test("no session is 401", async () => {
    const client = await seed();
    const response = await send(
      "PATCH",
      `/integration-clients/${client.id}`,
      {},
      { name: "x" }
    );
    expect(response.status).toBe(401);
  });

  test("an unknown client is a 404 integration_client_not_found; a malformed id a 422", async () => {
    const missing = await patch(crypto.randomUUID(), { name: "x" });
    expect(missing.status).toBe(404);
    expect(await refusal(missing)).toMatchObject({
      status: 404,
      code: "integration_client_not_found",
      data: null,
    });
    expect((await patch("not-a-uuid", { name: "x" })).status).toBe(422);
  });
});

describe("editing field by field", () => {
  test("the name, trimmed", async () => {
    const client = await seed();
    await ok(client.id, { name: `  ${tag} Dipangkas  ` });
    expect((await rowOf(client.id)).name).toBe(`${tag} Dipangkas`);
  });

  test("the scopes, without repeats", async () => {
    const client = await seed({ scopes: [] });
    await ok(client.id, { scopes: ["employees:read", "employees:read"] });
    expect((await detail(client.id)).scopes).toEqual(["employees:read"]);
  });

  test("the addresses: one spelling, without repeats, and clearable", async () => {
    const client = await seed();
    await ok(client.id, {
      allowedIps: ["192.168.151.40", " 192.168.151.40 ", "0:0:0:0:0:0:0:1"],
    });
    expect((await detail(client.id)).allowedIps).toEqual([
      "192.168.151.40",
      "::1",
    ]);
    await ok(client.id, { allowedIps: [] });
    expect((await detail(client.id)).allowedIps).toEqual([]);
  });

  test("the dates, and a null end means no end", async () => {
    const client = await seed({ validUntil: dayOffset(30) });
    await ok(client.id, { validFrom: dayOffset(1), validUntil: dayOffset(90) });
    expect(await detail(client.id)).toMatchObject({
      validFrom: dayOffset(1),
      validUntil: dayOffset(90),
    });
    await ok(client.id, { validUntil: null });
    expect(await detail(client.id)).toMatchObject({
      validFrom: dayOffset(1),
      validUntil: null,
    });
  });

  test("a field not sent is left exactly as it was, the token included", async () => {
    const client = await seed({
      allowedIps: ["192.168.151.40"],
      validFrom: dayOffset(1),
      validUntil: dayOffset(30),
    });
    const before = await rowOf(client.id);

    for (const body of [
      { name: `${tag} Lain` },
      { allowedIps: ["192.168.151.41"] },
      { validUntil: dayOffset(60) },
    ])
      await ok(client.id, body);
    const after = await rowOf(client.id);

    // The scopes were never sent: an absent array must not be defaulted.
    expect(after.scopes).toEqual(before.scopes);
    expect(after.validFrom).toBe(before.validFrom);
    expect(after.tokenHash).toBe(client.hash);
    expect(after.tokenPrefix).toBe(before.tokenPrefix);
    expect(after.createdBy).toBe(before.createdBy);
    expect(after.createdAt.getTime()).toBe(before.createdAt.getTime());
  });

  test("an empty body changes nothing and is a 200", async () => {
    const client = await seed();
    await ok(client.id, {});
    expect((await rowOf(client.id)).name).toBe(client.name);
  });
});

describe("what stamps the update time and moves the order", () => {
  const longAgo = new Date("2026-01-01T00:00:00Z");
  const windBack = (id: string) =>
    db.update(ic).set({ updatedAt: longAgo }).where(eq(ic.id, id));

  test("a change stamps it", async () => {
    const client = await seed();
    await windBack(client.id);
    await ok(client.id, { name: `${tag} Cap` });
    expect((await rowOf(client.id)).updatedAt.getTime()).toBeGreaterThan(
      longAgo.getTime()
    );
  });

  test("an edit that changes nothing leaves the stamp, and the list order, alone", async () => {
    const quiet = await seed({ allowedIps: ["192.168.151.40"] });
    await windBack(quiet.id);
    const other = await seed();
    const order = async () =>
      (
        (await (
          await send(
            "GET",
            `/integration-clients/?search=${encodeURIComponent(tag)}&perPage=100`,
            { cookie: manager.cookie }
          )
        ).json()) as { data: { data: { id: string }[] } }
      ).data.data
        .map((row) => row.id)
        .filter((id) => id === quiet.id || id === other.id);
    const before = await order();
    expect(before).toEqual([other.id, quiet.id]);

    const row = await rowOf(quiet.id);
    for (const body of [
      {},
      { name: quiet.name },
      { scopes: ["employees:read"] },
      { allowedIps: ["192.168.151.40"] },
      { validFrom: row.validFrom, validUntil: row.validUntil },
    ])
      await ok(quiet.id, body);

    expect((await rowOf(quiet.id)).updatedAt.getTime()).toBe(longAgo.getTime());
    expect(await order()).toEqual(before);
  });

  test("a change moves the client to the top of the list", async () => {
    const quiet = await seed();
    const other = await seed();
    await windBack(quiet.id);
    await ok(quiet.id, { name: `${tag} Naik` });
    const page = (await (
      await send(
        "GET",
        `/integration-clients/?search=${encodeURIComponent(tag)}&perPage=100`,
        { cookie: manager.cookie }
      )
    ).json()) as { data: { data: { id: string }[] } };
    const ids = page.data.data.map((row) => row.id);
    expect(ids.indexOf(quiet.id)).toBeLessThan(ids.indexOf(other.id));
  });
});

describe("refusals", () => {
  test("a revoked client stays dead, whatever is sent: 422 already_revoked on id", async () => {
    const client = await seed({ revokedAt: new Date(), revokedBy: manager.id });
    const before = await rowOf(client.id);

    for (const body of [
      {},
      { name: `${tag} Hidup` },
      { scopes: ["employees:read"] },
      { allowedIps: [] },
      { validFrom: today(), validUntil: null },
    ]) {
      const response = await patch(client.id, body);
      expect(response.status).toBe(422);
      const refused = await refusal(response);
      expect(refused).toMatchObject({ status: 422, code: "already_revoked" });
      expect(refused.errors?.[0]?.field).toBe("id");
    }
    const after = await rowOf(client.id);
    expect(after.name).toBe(before.name);
    expect(after.updatedAt).toEqual(before.updatedAt);
  });

  test("a name a live client holds is a 422 name_taken on name, whatever the case", async () => {
    const holder = await seed({ name: `${tag} Pemilik` });
    const other = await seed();
    for (const name of [holder.name, holder.name.toUpperCase()]) {
      const response = await patch(other.id, { name });
      expect(response.status).toBe(422);
      const refused = await refusal(response);
      expect(refused.code).toBe("name_taken");
      expect(refused.errors?.[0]?.field).toBe("name");
    }
    expect((await rowOf(other.id)).name).toBe(other.name);
  });

  test("a revoked client's name is free, and a client may keep or recase its own", async () => {
    const dead = await seed({
      name: `${tag} Bekas`,
      revokedAt: new Date(),
      revokedBy: manager.id,
    });
    const other = await seed();
    await ok(other.id, { name: dead.name });
    await ok(other.id, { name: dead.name });
    await ok(other.id, { name: dead.name.toUpperCase() });
  });

  test("two renames to one name at once: one wins, the other is name_taken, never a 500", async () => {
    const a = await seed();
    const b = await seed();
    const name = `${tag} Balapan`;
    const [x, y] = await Promise.all([
      patch(a.id, { name }),
      patch(b.id, { name }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 422]);
    expect((await refusal(x.status === 422 ? x : y)).code).toBe("name_taken");
  });

  test("a blank name after trimming is a 400 invalid_name; one that is empty or too long a 422", async () => {
    const client = await seed();
    const blank = await patch(client.id, { name: "   " });
    expect(blank.status).toBe(400);
    const refused = await refusal(blank);
    expect(refused.code).toBe("invalid_name");
    expect(refused.errors?.[0]?.field).toBe("name");
    expect((await patch(client.id, { name: "" })).status).toBe(422);
    expect((await patch(client.id, { name: "x".repeat(101) })).status).toBe(
      422
    );
    expect((await rowOf(client.id)).name).toBe(client.name);
  });

  test("an address that is not an IP is a 400 invalid_ip, and none is written", async () => {
    const client = await seed({ allowedIps: ["192.168.151.40"] });
    const response = await patch(client.id, {
      allowedIps: ["192.168.151.41", "server-hris"],
    });
    expect(response.status).toBe(400);
    const refused = await refusal(response);
    expect(refused.code).toBe("invalid_ip");
    expect(refused.errors?.[0]?.field).toBe("allowedIps");
    expect((await rowOf(client.id)).allowedIps).toEqual(["192.168.151.40"]);
  });

  test("the input is judged before the name is looked up: a taken name with a bad address or date is the 400, not name_taken", async () => {
    const holder = await seed({ name: `${tag} Pemegang` });
    const client = await seed();
    const badIp = await patch(client.id, {
      name: holder.name,
      allowedIps: ["server-hris"],
    });
    expect(badIp.status).toBe(400);
    expect((await refusal(badIp)).code).toBe("invalid_ip");

    const badDate = await patch(client.id, {
      name: holder.name,
      validFrom: dayOffset(10),
      validUntil: dayOffset(5),
    });
    expect(badDate.status).toBe(400);
    expect((await refusal(badDate)).code).toBe("invalid_range");
    expect((await rowOf(client.id)).name).toBe(client.name);
  });

  test("an address list is capped at 50 entries", async () => {
    const addresses = (n: number) =>
      Array.from({ length: n }, (_, i) => `10.20.${Math.floor(i / 200)}.${i}`);
    const client = await seed({ allowedIps: addresses(50) });
    expect((await patch(client.id, { allowedIps: addresses(51) })).status).toBe(
      422
    );
    expect((await rowOf(client.id)).allowedIps).toHaveLength(50);
    await ok(client.id, { allowedIps: addresses(49) });
  });

  test("no access at all, or one that does not exist, is a 422 validation_failed", async () => {
    const client = await seed();
    for (const scopes of [[], ["roster:write"], "employees:read"]) {
      const response = await patch(client.id, { scopes });
      expect(response.status).toBe(422);
      expect((await refusal(response)).code).toBe("validation_failed");
    }
    expect((await rowOf(client.id)).scopes).toEqual(["employees:read"]);
  });

  test("dates: not a date and null start are 422; no such day and a reversed range 400; a past end 422", async () => {
    const client = await seed({
      validFrom: dayOffset(-30),
      validUntil: dayOffset(30),
    });
    const before = await rowOf(client.id);

    expect((await patch(client.id, { validUntil: "31/12/2026" })).status).toBe(
      422
    );
    expect((await patch(client.id, { validFrom: null })).status).toBe(422);

    const noDay = await patch(client.id, { validUntil: "2027-02-31" });
    expect(noDay.status).toBe(400);
    const noDayBody = await refusal(noDay);
    expect(noDayBody.code).toBe("invalid_date");
    expect(noDayBody.errors?.[0]?.field).toBe("validUntil");

    const reversed = await patch(client.id, {
      validFrom: dayOffset(10),
      validUntil: dayOffset(5),
    });
    expect(reversed.status).toBe(400);
    const reversedBody = await refusal(reversed);
    expect(reversedBody.code).toBe("invalid_range");
    expect(reversedBody.errors?.[0]?.field).toBe("validUntil");

    const past = await patch(client.id, { validUntil: dayOffset(-1) });
    expect(past.status).toBe(422);
    const pastBody = await refusal(past);
    expect(pastBody.code).toBe("already_ended");
    expect(pastBody.errors?.[0]?.field).toBe("validUntil");

    const after = await rowOf(client.id);
    expect(after.validFrom).toBe(before.validFrom);
    expect(after.validUntil).toBe(before.validUntil);
  });

  test("a start sent alone is judged against the end the client already has", async () => {
    const client = await seed({ validUntil: dayOffset(10) });
    const response = await patch(client.id, { validFrom: dayOffset(20) });
    expect(response.status).toBe(400);
    expect((await refusal(response)).code).toBe("invalid_range");
  });
});

describe("the dates are judged only when sent", () => {
  /** A client whose end has passed, as time alone would leave it. */
  const expired = () =>
    seed({ validFrom: dayOffset(-30), validUntil: dayOffset(-1) });

  test("an expired client can be renamed, and its dates stay", async () => {
    const client = await expired();
    await ok(client.id, { name: `${tag} Lama` });
    const row = await rowOf(client.id);
    expect(row.name).toBe(`${tag} Lama`);
    expect(row.validUntil).toBe(dayOffset(-1));
  });

  test("its addresses and access can change too", async () => {
    const client = await expired();
    await ok(client.id, {
      allowedIps: ["192.168.151.40"],
      scopes: ["employees:read"],
    });
  });

  test("sending the past end again is refused: an end is judged when sent", async () => {
    const client = await expired();
    const response = await patch(client.id, { validUntil: dayOffset(-1) });
    expect(response.status).toBe(422);
    expect((await refusal(response)).code).toBe("already_ended");
  });

  test("new dates bring it back", async () => {
    const client = await expired();
    await ok(client.id, { validFrom: today(), validUntil: dayOffset(90) });
    expect(await detail(client.id)).toMatchObject({
      validFrom: today(),
      validUntil: dayOffset(90),
    });
  });

  test("a client not yet started keeps its future start while renamed", async () => {
    const client = await seed({ validFrom: dayOffset(5) });
    await ok(client.id, { name: `${tag} Nanti` });
    expect((await rowOf(client.id)).validFrom).toBe(dayOffset(5));
  });
});

describe("no field reaches a privilege column", () => {
  test("a body field outside the five is dropped, never written", async () => {
    const client = await seed();
    const victim = await seed();
    const before = await rowOf(client.id);
    const victimBefore = await rowOf(victim.id);

    for (const extra of [
      { revokedAt: new Date().toISOString() },
      { revokedBy: manager.id },
      { tokenHash: "x".repeat(64) },
      { tokenPrefix: "uvk_zzzzzz" },
      { token: "uvk_" + "A".repeat(43) },
      { createdBy: outsider.id },
      { lastUsedAt: null },
      { updatedAt: "2001-01-01T00:00:00Z" },
      { id: victim.id },
      { role: "admin" },
    ])
      await ok(client.id, { name: `${tag} Sisip`, ...extra });

    const after = await rowOf(client.id);
    expect(after.name).toBe(`${tag} Sisip`);
    expect(after.tokenHash).toBe(before.tokenHash);
    expect(after.tokenPrefix).toBe(before.tokenPrefix);
    expect(after.createdBy).toBe(before.createdBy);
    expect(after.revokedAt).toBeNull();
    expect(after.revokedBy).toBeNull();
    expect(after.updatedAt.getFullYear()).toBeGreaterThan(2001);
    expect(await rowOf(victim.id)).toEqual(victimBefore);
  });
});

describe("the change log", () => {
  let info: ReturnType<typeof spyOn<typeof logger, "info">>;
  beforeEach(() => {
    info = spyOn(logger, "info").mockImplementation(() => {});
  });
  afterEach(() => info.mockRestore());

  /** The calls that are this module's edit lines. */
  const edits = () =>
    info.mock.calls.filter(
      ([, message]) => message === "integration client edited"
    );

  test("one line per edit, naming the client, the account and each field's old and new value", async () => {
    const client = await seed({
      name: `${tag} Log`,
      allowedIps: ["192.168.151.40"],
      validUntil: dayOffset(30),
    });
    await ok(client.id, {
      name: `${tag} Log Baru`,
      scopes: ["employees:read"],
      allowedIps: ["192.168.151.41", "192.168.151.42"],
      validFrom: dayOffset(1),
      validUntil: null,
    });

    expect(edits()).toHaveLength(1);
    const [fields] = edits()[0]!;
    expect(fields).toEqual({
      clientId: client.id,
      clientName: `${tag} Log Baru`,
      actorId: manager.id,
      actorName: `${tag} admin`,
      // The scopes were sent but did not change: not reported as changed.
      changes: [
        { field: "name", from: `${tag} Log`, to: `${tag} Log Baru` },
        {
          field: "allowedIps",
          from: ["192.168.151.40"],
          to: ["192.168.151.41", "192.168.151.42"],
        },
        { field: "validFrom", from: today(), to: dayOffset(1) },
        { field: "validUntil", from: dayOffset(30), to: null },
      ],
    });
  });

  test("a change of access shows the old and the new list", async () => {
    const client = await seed({ scopes: [] });
    await ok(client.id, { scopes: ["employees:read"] });
    expect(edits()).toHaveLength(1);
    expect((edits()[0]![0] as { changes: unknown }).changes).toEqual([
      { field: "scopes", from: [], to: ["employees:read"] },
    ]);
  });

  test("an edit that changes nothing, and every refusal, log nothing", async () => {
    const client = await seed({ allowedIps: ["192.168.151.40"] });
    await ok(client.id, {});
    await ok(client.id, { name: client.name, allowedIps: ["192.168.151.40"] });
    await patch(client.id, { name: "   " });
    await patch(client.id, { allowedIps: ["nope"] });
    await patch(crypto.randomUUID(), { name: "x" });
    expect(edits()).toHaveLength(0);
  });

  test("never the token, its hash or its prefix, anywhere logged", async () => {
    const client = await seed();
    await ok(client.id, { name: `${tag} Rahasia`, allowedIps: [] });
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).not.toContain(client.token);
    expect(logged).not.toContain(client.token.slice(4));
    expect(logged).not.toContain(client.hash);
    expect(logged).not.toContain((await rowOf(client.id)).tokenPrefix);
  });
});
