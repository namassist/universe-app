/**
 * Reading and editing one integration client — the admin widening or
 * narrowing a live token (spec #139, ticket #150).
 *
 * What must hold: the token is kept and is never served again; access and
 * address changes bite on the service's very next request; a revoked client
 * stays dead; the dates are judged only when sent; no body field can reach a
 * privilege column; and every change is one log line that never holds the
 * token. Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/integration/test/clients.edit.test.ts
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

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { integrationClientRoutes } from "../clients";
import { errorHandler } from "../../../plugins/error-handler";
import { IntegrationEmployeesModule } from "../employees/index";
import { localDate, mintToken } from "@utils";

const app = new Elysia()
  .use(errorHandler)
  .use(integrationClientRoutes)
  .use(IntegrationEmployeesModule);
const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Ubah ${uid()}`;

const made = { users: [] as string[], roles: [] as string[] };

type Client = {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  allowedIps: string[];
  createdByName: string;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
};
type Created = Client & { token: string };
type Refusal = { code: string; message: string };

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

const create = async (
  body: {
    name?: string;
    scopes?: string[];
    allowedIps?: string[];
    validFrom?: string;
    validUntil?: string | null;
  } = {}
) => {
  const response = await send(
    "POST",
    "/integration-clients",
    { cookie: manager.cookie },
    {
      name: `${tag} ${uid()}`,
      scopes: ["employees:read"],
      allowedIps: [],
      ...body,
    }
  );
  expect(response.status).toBe(201);
  return (await response.json()) as Created;
};

const patch = (id: string, body: unknown, who = manager) =>
  send("PATCH", `/integration-clients/${id}`, { cookie: who.cookie }, body);
const get = (id: string, who = manager) =>
  send("GET", `/integration-clients/${id}`, { cookie: who.cookie });
const readWith = (token: string) =>
  send("GET", "/integrations/employees?limit=1", {
    authorization: `Bearer ${token}`,
  });
const rowOf = async (id: string) =>
  (await db.select().from(ic).where(eq(ic.id, id)))[0]!;
const codeOf = async (response: Response) =>
  ((await response.json()) as Refusal).code;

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

describe("reading one client", () => {
  test("serves the record for the edit page, never the token or its hash", async () => {
    const created = await create({ allowedIps: ["192.168.151.40"] });
    const response = await get(created.id);
    expect(response.status).toBe(200);
    const raw = await response.text();
    const client = JSON.parse(raw) as Client;

    expect(client.id).toBe(created.id);
    expect(client.name).toBe(created.name);
    expect(client.scopes).toEqual(["employees:read"]);
    expect(client.allowedIps).toEqual(["192.168.151.40"]);
    expect(client.validFrom).toBe(created.validFrom);
    expect(raw).not.toContain(created.token);
    expect(raw).not.toContain('"token"');
    expect(raw).not.toContain("tokenHash");
    expect(raw).not.toContain("token_hash");
  });

  test("a revoked client is still served, as revoked", async () => {
    const created = await create();
    await send("POST", `/integration-clients/${created.id}/revoke`, {
      cookie: manager.cookie,
    });
    const client = (await (await get(created.id)).json()) as Client;
    expect(client.revokedAt).not.toBeNull();
  });

  test("view may read one; someone without the menu may not; no session is 401", async () => {
    const created = await create();
    expect((await get(created.id, viewer)).status).toBe(200);
    expect((await get(created.id, outsider)).status).toBe(403);
    expect(
      (await send("GET", `/integration-clients/${created.id}`)).status
    ).toBe(401);
  });

  test("an unknown client is 404 and a malformed id is refused", async () => {
    expect((await get(crypto.randomUUID())).status).toBe(404);
    expect((await get("not-a-uuid")).status).toBe(422);
  });
});

describe("who may edit", () => {
  test("view and outsiders are refused, and nothing changes", async () => {
    const created = await create();
    for (const who of [viewer, outsider]) {
      expect((await patch(created.id, { name: `${tag} x` }, who)).status).toBe(
        403
      );
    }
    expect((await rowOf(created.id)).name).toBe(created.name);
  });

  test("no session is 401", async () => {
    const created = await create();
    const response = await send(
      "PATCH",
      `/integration-clients/${created.id}`,
      {},
      { name: "x" }
    );
    expect(response.status).toBe(401);
  });

  test("an unknown client is 404 and a malformed id is refused", async () => {
    expect((await patch(crypto.randomUUID(), { name: "x" })).status).toBe(404);
    expect((await patch("not-a-uuid", { name: "x" })).status).toBe(422);
  });
});

describe("editing field by field", () => {
  test("the name, trimmed", async () => {
    const created = await create();
    const response = await patch(created.id, { name: `  ${tag} Baru  ` });
    expect(response.status).toBe(200);
    const client = (await response.json()) as Client;
    expect(client.name).toBe(`${tag} Baru`);
    expect((await rowOf(created.id)).name).toBe(`${tag} Baru`);
  });

  test("the scopes, without repeats", async () => {
    const created = await create();
    const response = await patch(created.id, {
      scopes: ["employees:read", "employees:read"],
    });
    expect(response.status).toBe(200);
    expect(((await response.json()) as Client).scopes).toEqual([
      "employees:read",
    ]);
  });

  test("the addresses: kept in one spelling, without repeats, and clearable", async () => {
    const created = await create();
    const set = (await (
      await patch(created.id, {
        allowedIps: ["192.168.151.40", " 192.168.151.40 ", "0:0:0:0:0:0:0:1"],
      })
    ).json()) as Client;
    expect(set.allowedIps).toEqual(["192.168.151.40", "::1"]);

    const cleared = (await (
      await patch(created.id, { allowedIps: [] })
    ).json()) as Client;
    expect(cleared.allowedIps).toEqual([]);
  });

  test("the dates, and a null end means no end", async () => {
    const created = await create({ validUntil: dayOffset(30) });
    const moved = (await (
      await patch(created.id, {
        validFrom: dayOffset(1),
        validUntil: dayOffset(90),
      })
    ).json()) as Client;
    expect(moved.validFrom).toBe(dayOffset(1));
    expect(moved.validUntil).toBe(dayOffset(90));

    const open = (await (
      await patch(created.id, { validUntil: null })
    ).json()) as Client;
    expect(open.validUntil).toBeNull();
    expect(open.validFrom).toBe(dayOffset(1));
  });

  test("a field not sent is left exactly as it was", async () => {
    const created = await create({
      allowedIps: ["192.168.151.40"],
      validFrom: dayOffset(1),
      validUntil: dayOffset(30),
    });
    const before = await rowOf(created.id);

    for (const body of [
      { name: `${tag} Lain` },
      { allowedIps: ["192.168.151.41"] },
      { validUntil: dayOffset(60) },
    ]) {
      expect((await patch(created.id, body)).status).toBe(200);
    }
    const after = await rowOf(created.id);

    // The scopes were never sent: an absent array must not be defaulted.
    expect(after.scopes).toEqual(before.scopes);
    expect(after.validFrom).toBe(before.validFrom);
    expect(after.tokenHash).toBe(before.tokenHash);
    expect(after.tokenPrefix).toBe(before.tokenPrefix);
    expect(after.createdBy).toBe(before.createdBy);
    expect(after.createdAt.getTime()).toBe(before.createdAt.getTime());
  });

  test("the answer is the client, with no token", async () => {
    const created = await create();
    const raw = await (await patch(created.id, { name: `${tag} A` })).text();
    expect(raw).not.toContain(created.token);
    expect(raw).not.toContain('"token"');
    expect(raw).not.toContain("tokenHash");
    expect((JSON.parse(raw) as Client).tokenPrefix).toBe(created.tokenPrefix);
  });
});

describe("the token is kept", () => {
  test("it still authenticates after every kind of edit, and keeps its prefix", async () => {
    const created = await create();
    const before = await rowOf(created.id);

    for (const body of [
      { name: `${tag} Sama` },
      { scopes: ["employees:read"] },
      { allowedIps: [] },
      { validFrom: today(), validUntil: dayOffset(400) },
      { validUntil: null },
    ]) {
      expect((await patch(created.id, body)).status).toBe(200);
      expect((await readWith(created.token)).status).toBe(200);
    }
    const after = await rowOf(created.id);
    expect(after.tokenHash).toBe(before.tokenHash);
    expect(after.tokenPrefix).toBe(before.tokenPrefix);
  });
});

describe("access applies on the very next request", () => {
  /** A client holding no scope at all, which only the database can make. */
  async function seedWithoutAccess() {
    const minted = mintToken();
    const [row] = await db
      .insert(ic)
      .values({
        name: `${tag} tanpa akses ${uid()}`,
        tokenHash: minted.hash,
        tokenPrefix: minted.prefix,
        scopes: [],
        allowedIps: [],
        validFrom: today(),
        createdBy: manager.id,
      })
      .returning({ id: ic.id });
    return { id: row!.id, token: minted.token };
  }

  test("a widened scope is accepted at once", async () => {
    const seeded = await seedWithoutAccess();
    expect((await readWith(seeded.token)).status).toBe(403);

    const response = await patch(seeded.id, { scopes: ["employees:read"] });
    expect(response.status).toBe(200);
    expect((await readWith(seeded.token)).status).toBe(200);
  });

  test("a scope taken away is refused on the next request", async () => {
    // One scope exists today, so the API cannot narrow to none (a client
    // without access is refused, below); the very next request reads the
    // stored scopes either way, which this pins for the day a second exists.
    const created = await create();
    expect((await readWith(created.token)).status).toBe(200);
    await db.update(ic).set({ scopes: [] }).where(eq(ic.id, created.id));
    const refused = await readWith(created.token);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe("forbidden");
  });

  test("a narrowed address list refuses the next request", async () => {
    const created = await create();
    expect((await readWith(created.token)).status).toBe(200);

    await patch(created.id, { allowedIps: ["192.168.151.40"] });
    const refused = await readWith(created.token);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe("ip_not_allowed");

    await patch(created.id, { allowedIps: [] });
    expect((await readWith(created.token)).status).toBe(200);
  });

  test("a start date in the future stops it, and an end date restores it", async () => {
    const created = await create();
    await patch(created.id, { validFrom: dayOffset(3) });
    const early = await readWith(created.token);
    expect(early.status).toBe(401);
    expect(await codeOf(early)).toBe("token_not_yet_valid");

    await patch(created.id, { validFrom: today() });
    expect((await readWith(created.token)).status).toBe(200);
  });

  test("an access change on a client with no scopes sent never widens anything", async () => {
    const seeded = await seedWithoutAccess();
    expect((await patch(seeded.id, { name: `${tag} Nama` })).status).toBe(200);
    expect((await rowOf(seeded.id)).scopes).toEqual([]);
    expect((await readWith(seeded.token)).status).toBe(403);
  });
});

describe("refusals", () => {
  test("a revoked client stays dead, whatever is sent", async () => {
    const created = await create();
    await send("POST", `/integration-clients/${created.id}/revoke`, {
      cookie: manager.cookie,
    });
    const before = await rowOf(created.id);

    for (const body of [
      {},
      { name: `${tag} Hidup` },
      { scopes: ["employees:read"] },
      { allowedIps: [] },
      { validFrom: today(), validUntil: null },
    ]) {
      const response = await patch(created.id, body);
      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe("already_revoked");
    }
    const after = await rowOf(created.id);
    expect(after.name).toBe(before.name);
    expect(after.revokedAt).toEqual(before.revokedAt);
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect((await readWith(created.token)).status).toBe(401);
  });

  test("a name a live client holds is taken, whatever its case", async () => {
    const holder = await create({ name: `${tag} Pemilik` });
    const other = await create();

    for (const name of [holder.name, holder.name.toUpperCase()]) {
      const response = await patch(other.id, { name });
      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe("name_taken");
    }
    expect((await rowOf(other.id)).name).toBe(other.name);
  });

  test("a revoked client's name is free, and a client may keep or recase its own", async () => {
    const dead = await create({ name: `${tag} Bekas` });
    await send("POST", `/integration-clients/${dead.id}/revoke`, {
      cookie: manager.cookie,
    });
    const other = await create();
    expect((await patch(other.id, { name: dead.name })).status).toBe(200);
    expect((await patch(other.id, { name: dead.name })).status).toBe(200);
    expect(
      (await patch(other.id, { name: dead.name.toUpperCase() })).status
    ).toBe(200);
  });

  test("two renames to one name at once: one wins, the other is name_taken, never a 500", async () => {
    const a = await create();
    const b = await create();
    const name = `${tag} Balapan`;
    const [x, y] = await Promise.all([
      patch(a.id, { name }),
      patch(b.id, { name }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
  });

  test("a blank name, or one over the limit", async () => {
    const created = await create();
    const blank = await patch(created.id, { name: "   " });
    expect(blank.status).toBe(422);
    expect(await codeOf(blank)).toBe("invalid_name");
    expect((await patch(created.id, { name: "" })).status).toBe(422);
    expect((await patch(created.id, { name: "x".repeat(101) })).status).toBe(
      422
    );
    expect((await rowOf(created.id)).name).toBe(created.name);
  });

  test("an address list is capped at 50 entries, on create and on edit", async () => {
    const addresses = (n: number) =>
      Array.from({ length: n }, (_, i) => `10.20.${Math.floor(i / 200)}.${i}`);
    const created = await create({ allowedIps: addresses(50) });
    expect((await rowOf(created.id)).allowedIps).toHaveLength(50);

    const tooMany = await send(
      "POST",
      "/integration-clients",
      { cookie: manager.cookie },
      {
        name: `${tag} ${uid()}`,
        scopes: ["employees:read"],
        allowedIps: addresses(51),
      }
    );
    expect(tooMany.status).toBe(422);

    expect(
      (await patch(created.id, { allowedIps: addresses(51) })).status
    ).toBe(422);
    expect((await rowOf(created.id)).allowedIps).toHaveLength(50);
    expect(
      (await patch(created.id, { allowedIps: addresses(49) })).status
    ).toBe(200);
  });

  test("an address that is not one", async () => {
    const created = await create({ allowedIps: ["192.168.151.40"] });
    const response = await patch(created.id, {
      allowedIps: ["192.168.151.41", "server-hris"],
    });
    expect(response.status).toBe(422);
    expect(await codeOf(response)).toBe("invalid_ip");
    expect((await rowOf(created.id)).allowedIps).toEqual(["192.168.151.40"]);
  });

  test("no access at all, or one that does not exist", async () => {
    const created = await create();
    expect((await patch(created.id, { scopes: [] })).status).toBe(422);
    expect((await patch(created.id, { scopes: ["roster:write"] })).status).toBe(
      422
    );
    expect((await patch(created.id, { scopes: "employees:read" })).status).toBe(
      422
    );
    expect((await rowOf(created.id)).scopes).toEqual(["employees:read"]);
  });

  test("dates: not a date, no such day, an end before the start, an end already past", async () => {
    const created = await create({
      validFrom: dayOffset(-30),
      validUntil: dayOffset(30),
    });
    const before = await rowOf(created.id);

    expect((await patch(created.id, { validUntil: "31/12/2026" })).status).toBe(
      422
    );
    expect((await patch(created.id, { validFrom: null })).status).toBe(422);
    const noDay = await patch(created.id, { validUntil: "2027-02-31" });
    expect(await codeOf(noDay)).toBe("invalid_date");
    const reversed = await patch(created.id, {
      validFrom: dayOffset(10),
      validUntil: dayOffset(5),
    });
    expect(reversed.status).toBe(422);
    expect(await codeOf(reversed)).toBe("invalid_range");
    const past = await patch(created.id, { validUntil: dayOffset(-1) });
    expect(past.status).toBe(422);
    expect(await codeOf(past)).toBe("already_ended");

    const after = await rowOf(created.id);
    expect(after.validFrom).toBe(before.validFrom);
    expect(after.validUntil).toBe(before.validUntil);
  });

  test("a start sent alone is judged against the end the client already has", async () => {
    const created = await create({ validUntil: dayOffset(10) });
    const response = await patch(created.id, { validFrom: dayOffset(20) });
    expect(response.status).toBe(422);
    expect(await codeOf(response)).toBe("invalid_range");
  });

  test("a refusal writes no change and no log line", async () => {
    const created = await create();
    const log = spyOn(console, "log");
    try {
      await patch(created.id, { name: "   " });
      await patch(created.id, { allowedIps: ["nope"] });
      await patch(crypto.randomUUID(), { name: "x" });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
});

describe("the dates are judged only when sent", () => {
  /** A client whose end has passed, as time alone would leave it. */
  async function expired() {
    const created = await create();
    await db
      .update(ic)
      .set({ validFrom: dayOffset(-30), validUntil: dayOffset(-1) })
      .where(eq(ic.id, created.id));
    return created;
  }

  test("an expired client can be renamed, and its dates stay", async () => {
    const created = await expired();
    const response = await patch(created.id, { name: `${tag} Lama` });
    expect(response.status).toBe(200);
    const row = await rowOf(created.id);
    expect(row.name).toBe(`${tag} Lama`);
    expect(row.validUntil).toBe(dayOffset(-1));
    expect((await readWith(created.token)).status).toBe(401);
  });

  test("its addresses and access can change too", async () => {
    const created = await expired();
    const response = await patch(created.id, {
      allowedIps: ["192.168.151.40"],
      scopes: ["employees:read"],
    });
    expect(response.status).toBe(200);
  });

  test("sending the past end again is refused: an end is judged when sent", async () => {
    const created = await expired();
    const response = await patch(created.id, { validUntil: dayOffset(-1) });
    expect(response.status).toBe(422);
    expect(await codeOf(response)).toBe("already_ended");
  });

  test("new dates bring it back", async () => {
    const created = await expired();
    const response = await patch(created.id, {
      validFrom: today(),
      validUntil: dayOffset(90),
    });
    expect(response.status).toBe(200);
    expect((await readWith(created.token)).status).toBe(200);
  });

  test("a client not yet started can keep its future start while renamed", async () => {
    const created = await create({ validFrom: dayOffset(5) });
    expect((await patch(created.id, { name: `${tag} Nanti` })).status).toBe(
      200
    );
    expect((await rowOf(created.id)).validFrom).toBe(dayOffset(5));
  });
});

describe("no field reaches a privilege column", () => {
  test("a body field outside the five is dropped, never written", async () => {
    const created = await create();
    const victim = await create();
    const before = await rowOf(created.id);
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
    ]) {
      const response = await patch(created.id, {
        name: `${tag} Sisip`,
        ...extra,
      });
      expect(response.status).toBe(200);
    }
    const after = await rowOf(created.id);
    expect(after.name).toBe(`${tag} Sisip`);
    expect(after.tokenHash).toBe(before.tokenHash);
    expect(after.tokenPrefix).toBe(before.tokenPrefix);
    expect(after.createdBy).toBe(before.createdBy);
    expect(after.revokedAt).toBeNull();
    expect(after.revokedBy).toBeNull();
    expect(after.updatedAt.getFullYear()).toBeGreaterThan(2001);
    expect((await readWith(created.token)).status).toBe(200);
    expect(await rowOf(victim.id)).toEqual(victimBefore);
  });

  test("the removed validity route is gone", async () => {
    const created = await create();
    const response = await send(
      "POST",
      `/integration-clients/${created.id}/validity`,
      { cookie: manager.cookie },
      { validFrom: today(), validUntil: null }
    );
    expect(response.status).toBe(404);
  });
});

describe("what stamps the update time", () => {
  const longAgo = new Date("2026-01-01T00:00:00Z");
  const windBack = (id: string) =>
    db.update(ic).set({ updatedAt: longAgo }).where(eq(ic.id, id));

  test("a change stamps it", async () => {
    const created = await create();
    await windBack(created.id);
    await patch(created.id, { name: `${tag} Cap` });
    expect((await rowOf(created.id)).updatedAt.getTime()).toBeGreaterThan(
      longAgo.getTime()
    );
  });

  test("an edit that changes nothing leaves it, and the log, alone", async () => {
    const created = await create({ allowedIps: ["192.168.151.40"] });
    await windBack(created.id);
    const log = spyOn(console, "log");
    try {
      for (const body of [
        {},
        { name: created.name },
        { scopes: ["employees:read"] },
        { allowedIps: ["192.168.151.40"] },
        { validFrom: created.validFrom, validUntil: created.validUntil },
      ]) {
        expect((await patch(created.id, body)).status).toBe(200);
      }
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
    expect((await rowOf(created.id)).updatedAt.getTime()).toBe(
      longAgo.getTime()
    );
  });
});

describe("the change log", () => {
  let log: ReturnType<typeof spyOn<Console, "log">>;
  beforeEach(() => {
    log = spyOn(console, "log");
  });
  afterEach(() => log.mockRestore());

  const lines = () => log.mock.calls.map((call) => call.join(" "));

  test("one line per edit, naming the client, the account and each change", async () => {
    const created = await create({
      name: `${tag} Log`,
      allowedIps: ["192.168.151.40"],
      validUntil: dayOffset(30),
    });
    log.mockClear();

    const response = await patch(created.id, {
      name: `${tag} Log Baru`,
      scopes: ["employees:read"],
      allowedIps: ["192.168.151.41", "192.168.151.42"],
      validFrom: dayOffset(1),
      validUntil: null,
    });
    expect(response.status).toBe(200);

    expect(lines()).toHaveLength(1);
    const line = lines()[0]!;
    expect(line.startsWith("[integration] ")).toBe(true);
    expect(line).toContain(created.id);
    expect(line).toContain(manager.id);
    expect(line).toContain(`${tag} admin`);
    expect(line).toContain(`"${tag} Log" → "${tag} Log Baru"`);
    expect(line).toContain(
      `allowedIps: ["192.168.151.40"] → ["192.168.151.41","192.168.151.42"]`
    );
    expect(line).toContain(`validFrom: "${today()}" → "${dayOffset(1)}"`);
    expect(line).toContain(`validUntil: "${dayOffset(30)}" → null`);
    // The access was sent but did not change: it is not reported as changed.
    expect(line).not.toContain("scopes");
  });

  test("a change of access shows the old and the new list", async () => {
    const minted = mintToken();
    const [row] = await db
      .insert(ic)
      .values({
        name: `${tag} Akses ${uid()}`,
        tokenHash: minted.hash,
        tokenPrefix: minted.prefix,
        scopes: [],
        allowedIps: [],
        validFrom: today(),
        createdBy: manager.id,
      })
      .returning({ id: ic.id });
    log.mockClear();

    expect((await patch(row!.id, { scopes: ["employees:read"] })).status).toBe(
      200
    );
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain(`scopes: [] → ["employees:read"]`);
  });

  test("never the token or its prefix, in the line or anywhere logged", async () => {
    const created = await create();
    log.mockClear();
    const error = spyOn(console, "error");
    try {
      await patch(created.id, { name: `${tag} Rahasia`, allowedIps: [] });
      await patch(created.id, { name: "   " });
      const everything = [
        ...lines(),
        ...error.mock.calls.map((c) => c.join(" ")),
      ].join("\n");
      expect(everything).not.toContain(created.token);
      expect(everything).not.toContain(created.tokenPrefix);
      expect(everything).not.toContain(created.token.slice(4));
    } finally {
      error.mockRestore();
    }
  });

  test("a name with line breaks cannot forge a second line", async () => {
    const created = await create();
    log.mockClear();
    const forged = `${tag} x\n[integration] "Bank" GET /v1/integrations/employees from 10.0.0.1`;
    expect((await patch(created.id, { name: forged })).status).toBe(200);

    expect(lines()).toHaveLength(1);
    expect(lines()[0]).not.toContain("\n");
    expect(lines()[0]).not.toContain("\r");
  });

  test("the Unicode line separators cannot split the line either", async () => {
    const separators = "\u2028\u2029\u0085";
    // Names with them go in the client and in the acting account.
    const actor = await makeUser([{ menu: "integrations", mode: "manage" }]);
    await db
      .update(schema.users)
      .set({ name: `${tag} act${separators}or` })
      .where(eq(schema.users.id, actor.id));
    const created = await create({ name: `${tag} a${separators}b` });
    log.mockClear();

    const response = await patch(
      created.id,
      { name: `${tag} c${separators}d`, allowedIps: ["192.168.151.40"] },
      actor
    );
    expect(response.status).toBe(200);

    expect(lines()).toHaveLength(1);
    const line = lines()[0]!;
    for (const separator of ["\n", "\r", "\u2028", "\u2029", "\u0085"])
      expect(line).not.toContain(separator);
    expect(line.startsWith("[integration] edited ")).toBe(true);
    // Still readable: the separators are written out, not dropped.
    expect(line).toContain("\\u2028");
    expect(line).not.toContain(created.token);
    expect(line).not.toContain(created.tokenPrefix);
  });
});
