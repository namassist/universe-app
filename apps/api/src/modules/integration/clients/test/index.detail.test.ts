/**
 * Reading one integration client over HTTP (#314): the edit page's prefetch.
 * A revoked client is served too, as revoked; never its token or its hash; an
 * id that matches no client is a 404 `integration_client_not_found`, one that
 * is no uuid a 422.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { inArray } from "drizzle-orm";
import type { AccessMode, MenuSlug } from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../../auth/service";
import { db, schema } from "../../../../db/index";
import { redis } from "../../../../libs/redis";
import { errorHandler } from "../../../../plugins/error-handler";
import { ClientsModule } from "../index";

const app = new Elysia().use(errorHandler).use(ClientsModule);
const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Detail ${uid()}`;
const made = { users: [] as string[], roles: [] as string[] };

type Client = {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  allowedIps: string[];
  createdByName: string;
  lastUsedAt: string | null;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
  revokedByName: string | null;
};
type Detail = { status: number; success: boolean; data: Client };
type Refusal = { status: number; success: boolean; code: string; data?: null };

async function makeUser(grants: { menu: MenuSlug; mode: AccessMode }[]) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-detail-${uid()}`, name: tag, scope: "all" })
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

const get = (id: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost/integration-clients/${id}`, {
      headers: cookie ? { cookie } : {},
    })
  );

let manager = { id: "", cookie: "" };
let viewer = { id: "", cookie: "" };
let outsider = { id: "", cookie: "" };

async function seed(values: Partial<typeof ic.$inferInsert> = {}) {
  const [row] = await db
    .insert(ic)
    .values({
      name: `${tag} ${uid()}`,
      tokenHash: `zz-${crypto.randomUUID()}`,
      tokenPrefix: "uvk_zzzzzz",
      scopes: ["employees:read"],
      allowedIps: ["192.168.151.40"],
      createdBy: manager.id,
      ...values,
    })
    .returning({ id: ic.id, name: ic.name, tokenHash: ic.tokenHash });
  return row!;
}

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
  test("serves the client in the envelope, never the token or its hash", async () => {
    const row = await seed();
    const response = await get(row.id, viewer.cookie);
    expect(response.status).toBe(200);
    const raw = await response.text();
    const body = JSON.parse(raw) as Detail;

    expect(body).toMatchObject({ status: 200, success: true });
    expect(body.data).toMatchObject({
      id: row.id,
      name: row.name,
      tokenPrefix: "uvk_zzzzzz",
      scopes: ["employees:read"],
      allowedIps: ["192.168.151.40"],
      createdByName: `${tag} admin`,
      lastUsedAt: null,
      validUntil: null,
      revokedAt: null,
      revokedByName: null,
    });
    expect(raw).not.toContain(row.tokenHash);
    expect(raw).not.toContain('"token"');
    expect(raw).not.toContain("tokenHash");
    expect(raw).not.toContain("token_hash");
  });

  test("a revoked client is still served, as revoked, with who revoked it", async () => {
    const row = await seed({ revokedAt: new Date(), revokedBy: manager.id });
    const body = (await (await get(row.id, viewer.cookie)).json()) as Detail;
    expect(body.data.revokedAt).not.toBeNull();
    expect(body.data.revokedByName).toBe(`${tag} admin`);
  });

  test("an id that matches no client is a 404 integration_client_not_found", async () => {
    const response = await get(crypto.randomUUID(), viewer.cookie);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      status: 404,
      success: false,
      code: "integration_client_not_found",
      data: null,
    });
  });

  test("a malformed id is a 422", async () => {
    const response = await get("not-a-uuid", viewer.cookie);
    expect(response.status).toBe(422);
    expect(((await response.json()) as Refusal).code).toBe("validation_failed");
  });

  test("view and manage may read; someone without the menu is 403; no session is 401", async () => {
    const row = await seed();
    expect((await get(row.id, manager.cookie)).status).toBe(200);
    expect((await get(row.id, outsider.cookie)).status).toBe(403);
    expect((await get(row.id)).status).toBe(401);
  });
});
