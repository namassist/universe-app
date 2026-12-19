/**
 * Rotating and revoking an integration client over HTTP (#314). Rotate: 200
 * with the client and its new token in `data`, `no-store`, new dates, the last
 * use cleared, the old token dead on the next request. Revoke: 200 with no
 * data, who and when stamped, the token dead, the name free, and two revokes
 * at once cannot both succeed. Only `manage` may do either.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import type { AccessMode, MenuSlug } from "@universe/contracts";
import { IntegrationClientRepository } from "@repositories";
import { hashToken, localDate, mintToken } from "@utils";

import { createSession, SESSION_COOKIE } from "../../../auth/service";
import { db, schema } from "../../../../db/index";
import { redis } from "../../../../libs/redis";
import { errorHandler } from "../../../../plugins/error-handler";
import { ClientsModule } from "../index";

const app = new Elysia().use(errorHandler).use(ClientsModule);
const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Aksi ${uid()}`;
const made = { users: [] as string[], roles: [] as string[] };

type Client = {
  id: string;
  name: string;
  tokenPrefix: string;
  allowedIps: string[];
  lastUsedAt: string | null;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
  revokedByName: string | null;
};
type Rotated = {
  status: number;
  success: boolean;
  data: Client & { token: string };
};
type Refusal = {
  status: number;
  success: boolean;
  code: string;
  errors?: { field: string; message: string }[];
  data?: null;
};

async function makeUser(grants: { menu: MenuSlug; mode: AccessMode }[]) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-aksi-${uid()}`, name: tag, scope: "all" })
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

const today = () => localDate(new Date());
const dayOffset = (days: number) =>
  localDate(new Date(Date.now() + days * 86_400_000));

async function seed(values: Partial<typeof ic.$inferInsert> = {}) {
  const minted = mintToken();
  const [row] = await db
    .insert(ic)
    .values({
      name: `${tag} ${uid()}`,
      tokenHash: minted.hash,
      tokenPrefix: minted.prefix,
      scopes: ["employees:read"],
      allowedIps: ["192.168.151.40"],
      validFrom: today(),
      createdBy: manager.id,
      ...values,
    })
    .returning({ id: ic.id, name: ic.name });
  return { id: row!.id, name: row!.name, token: minted.token };
}

const rotate = (id: string, body: unknown, who = manager) =>
  send(
    "POST",
    `/integration-clients/${id}/rotate`,
    { cookie: who.cookie },
    body
  );
const revoke = (id: string, who = manager) =>
  send("POST", `/integration-clients/${id}/revoke`, { cookie: who.cookie });
const rowOf = async (id: string) =>
  (await db.select().from(ic).where(eq(ic.id, id)))[0]!;
const refusal = async (response: Response) =>
  (await response.json()) as Refusal;
const live = (token: string) =>
  IntegrationClientRepository().findLiveByTokenHash(hashToken(token));
const dates = () => ({ validFrom: today(), validUntil: dayOffset(180) });

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  manager = await makeUser([{ menu: "integrations", mode: "manage" }]);
  viewer = await makeUser([{ menu: "integrations", mode: "view" }]);
});

afterAll(async () => {
  if (made.users.length) {
    await db.delete(ic).where(inArray(ic.createdBy, made.users));
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  }
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("rotating a token", () => {
  test("200 answers the client and its new token in data, never cached; the old token stops", async () => {
    const client = await seed({ lastUsedAt: new Date() });
    const response = await rotate(client.id, dates());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Rotated;

    expect(body).toMatchObject({ status: 200, success: true });
    expect(body.data.id).toBe(client.id);
    expect(body.data.token).not.toBe(client.token);
    expect(body.data.token.startsWith(body.data.tokenPrefix)).toBe(true);
    // Name, addresses stay; the dates are the new ones; the last use is cleared.
    expect(body.data).toMatchObject({
      name: client.name,
      allowedIps: ["192.168.151.40"],
      validFrom: today(),
      validUntil: dayOffset(180),
      lastUsedAt: null,
    });

    expect(await live(client.token)).toBeNull();
    expect((await live(body.data.token))?.id).toBe(client.id);
  });

  test("rotating stamps the update time", async () => {
    const longAgo = new Date("2026-01-01T00:00:00Z");
    const client = await seed({ updatedAt: longAgo });
    await rotate(client.id, dates());
    expect((await rowOf(client.id)).updatedAt.getTime()).toBeGreaterThan(
      longAgo.getTime()
    );
  });

  test("the answer carries no hash, and the detail never shows the new token", async () => {
    const client = await seed();
    const raw = await (await rotate(client.id, dates())).text();
    const token = (JSON.parse(raw) as Rotated).data.token;
    expect(raw).not.toContain("tokenHash");
    expect(raw).not.toContain(hashToken(token));
    const detail = await (
      await send("GET", `/integration-clients/${client.id}`, {
        cookie: manager.cookie,
      })
    ).text();
    expect(detail).not.toContain(token);
  });

  test("a revoked client is a 422 already_revoked on id, and nothing changes", async () => {
    const client = await seed({ revokedAt: new Date(), revokedBy: manager.id });
    const before = await rowOf(client.id);
    const response = await rotate(client.id, dates());
    expect(response.status).toBe(422);
    const refused = await refusal(response);
    expect(refused).toMatchObject({ status: 422, code: "already_revoked" });
    expect(refused.errors?.[0]?.field).toBe("id");
    expect((await rowOf(client.id)).tokenHash).toBe(before.tokenHash);
  });

  test("an unknown client is a 404 integration_client_not_found; a malformed id a 422", async () => {
    const missing = await rotate(crypto.randomUUID(), dates());
    expect(missing.status).toBe(404);
    expect((await refusal(missing)).code).toBe("integration_client_not_found");
    expect((await rotate("not-a-uuid", dates())).status).toBe(422);
  });

  test("the dates are judged as at creation, and the old token survives a refusal", async () => {
    const client = await seed();
    const noDay = await rotate(client.id, {
      validFrom: today(),
      validUntil: "2027-02-31",
    });
    expect(noDay.status).toBe(400);
    expect((await refusal(noDay)).code).toBe("invalid_date");

    const reversed = await rotate(client.id, {
      validFrom: dayOffset(10),
      validUntil: dayOffset(5),
    });
    expect(reversed.status).toBe(400);
    expect((await refusal(reversed)).code).toBe("invalid_range");

    const past = await rotate(client.id, {
      validFrom: dayOffset(-30),
      validUntil: dayOffset(-1),
    });
    expect(past.status).toBe(422);
    expect((await refusal(past)).code).toBe("already_ended");

    // Both dates are required: a body without them is the schema's 422.
    expect((await rotate(client.id, {})).status).toBe(422);
    expect((await live(client.token))?.id).toBe(client.id);
  });

  test("the dates are judged before the client is looked up: a bad range is the 400 for an unknown or a revoked client too", async () => {
    const reversed = {
      validFrom: dayOffset(10),
      validUntil: dayOffset(5),
    };
    const unknown = await rotate(crypto.randomUUID(), reversed);
    expect(unknown.status).toBe(400);
    expect((await refusal(unknown)).code).toBe("invalid_range");

    const revoked = await seed({
      revokedAt: new Date(),
      revokedBy: manager.id,
    });
    const dead = await rotate(revoked.id, reversed);
    expect(dead.status).toBe(400);
    expect((await refusal(dead)).code).toBe("invalid_range");
  });

  test("view and no session are refused, 401 before 403", async () => {
    const client = await seed();
    expect((await rotate(client.id, dates(), viewer)).status).toBe(403);
    const anonymous = await send(
      "POST",
      `/integration-clients/${client.id}/rotate`,
      {},
      dates()
    );
    expect(anonymous.status).toBe(401);
    expect((await live(client.token))?.id).toBe(client.id);
  });
});

describe("revoking a client", () => {
  test("200 with no data; who and when are stamped; the token stops", async () => {
    const client = await seed();
    const response = await revoke(client.id);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 200,
      success: true,
      data: null,
    });

    const detail = (await (
      await send("GET", `/integration-clients/${client.id}`, {
        cookie: manager.cookie,
      })
    ).json()) as { data: Client };
    expect(detail.data.revokedAt).not.toBeNull();
    expect(detail.data.revokedByName).toBe(`${tag} admin`);
    expect(await live(client.token)).toBeNull();
  });

  test("its name is free again for a new client", async () => {
    const client = await seed({ name: `${tag} Ganti` });
    await revoke(client.id);
    const again = await send(
      "POST",
      "/integration-clients/",
      { cookie: manager.cookie },
      { name: client.name, scopes: ["employees:read"] }
    );
    expect(again.status).toBe(201);
  });

  test("revoking twice is a 422 already_revoked on id, and the first stamp stays", async () => {
    const client = await seed();
    await revoke(client.id);
    const first = await rowOf(client.id);

    const second = await revoke(client.id);
    expect(second.status).toBe(422);
    const refused = await refusal(second);
    expect(refused).toMatchObject({ status: 422, code: "already_revoked" });
    expect(refused.errors?.[0]?.field).toBe("id");
    expect((await rowOf(client.id)).revokedAt).toEqual(first.revokedAt);
  });

  test("two revokes at once: one succeeds, the other is already_revoked", async () => {
    const client = await seed();
    const other = await makeUser([{ menu: "integrations", mode: "manage" }]);
    const [x, y] = await Promise.all([
      revoke(client.id),
      revoke(client.id, other),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 422]);
    expect((await refusal(x.status === 422 ? x : y)).code).toBe(
      "already_revoked"
    );
    const row = await rowOf(client.id);
    expect([manager.id, other.id]).toContain(row.revokedBy!);
  });

  test("an unknown client is a 404 integration_client_not_found; a malformed id a 422", async () => {
    const missing = await revoke(crypto.randomUUID());
    expect(missing.status).toBe(404);
    expect(await refusal(missing)).toMatchObject({
      status: 404,
      code: "integration_client_not_found",
      data: null,
    });
    expect((await revoke("not-a-uuid")).status).toBe(422);
  });

  test("view and no session are refused, 401 before 403, and the client stays live", async () => {
    const client = await seed();
    expect((await revoke(client.id, viewer)).status).toBe(403);
    const anonymous = await send(
      "POST",
      `/integration-clients/${client.id}/revoke`
    );
    expect(anonymous.status).toBe(401);
    expect((await live(client.token))?.id).toBe(client.id);
  });
});
