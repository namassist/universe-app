/**
 * Registering an integration client over HTTP (#314): the token is shown once
 * (201, `data` carries the client and its `token`, `no-store`) and is the only
 * time it is; what is stored is never enough to use it; each refusal of the
 * table answers its status, its word `code` and the field at fault, before
 * anything is written; only `manage` may write, and a missing session is a 401
 * before any 403.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray, like } from "drizzle-orm";
import type { AccessMode, MenuSlug } from "@universe/contracts";
import { IntegrationClientRepository } from "@repositories";
import { hashToken, localDate } from "@utils";

import { createSession, SESSION_COOKIE } from "../../../auth/service";
import { db, schema } from "../../../../db/index";
import { redis } from "../../../../libs/redis";
import { errorHandler } from "../../../../plugins/error-handler";
import { ClientsModule } from "../index";

const app = new Elysia().use(errorHandler).use(ClientsModule);
const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Buat ${uid()}`;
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
};
type Created = {
  status: number;
  success: boolean;
  message: string;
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
    .values({ slug: `zz-buat-${uid()}`, name: tag, scope: "all" })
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

const create = (
  body: Record<string, unknown> = {},
  who: { cookie: string } | null = manager
) =>
  send("POST", "/integration-clients/", who ? { cookie: who.cookie } : {}, {
    name: `${tag} ${uid()}`,
    scopes: ["employees:read"],
    ...body,
  });
const created = async (body: Record<string, unknown> = {}) => {
  const response = await create(body);
  expect(response.status).toBe(201);
  return ((await response.json()) as Created).data;
};
const refusal = async (response: Response) =>
  (await response.json()) as Refusal;
const mine = () =>
  db
    .select()
    .from(ic)
    .where(like(ic.name, `${tag}%`));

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

describe("the token is shown once", () => {
  test("201 answers the client and its token in data, never cached", async () => {
    const response = await create({ name: `${tag} HRIS` });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Created;

    expect(body).toMatchObject({ status: 201, success: true });
    expect(body.data).toMatchObject({
      name: `${tag} HRIS`,
      scopes: ["employees:read"],
      allowedIps: [],
      createdByName: `${tag} admin`,
      lastUsedAt: null,
      validFrom: today(),
      validUntil: null,
      revokedAt: null,
    });
    expect(body.data.token.startsWith(body.data.tokenPrefix)).toBe(true);
  });

  test("the token works at once, and only its hash is kept", async () => {
    const response = await create();
    const raw = await response.text();
    const client = (JSON.parse(raw) as Created).data;
    expect(raw).not.toContain("tokenHash");
    expect(raw).not.toContain(hashToken(client.token));

    const found = await IntegrationClientRepository().findLiveByTokenHash(
      hashToken(client.token)
    );
    expect(found?.id).toBe(client.id);

    const [row] = await db.select().from(ic).where(eq(ic.id, client.id));
    expect(row!.tokenHash).toBe(hashToken(client.token));
    expect(JSON.stringify(row)).not.toContain(client.token);
  });

  test("the detail and the list never carry the token afterwards", async () => {
    const client = await created();
    for (const path of [
      `/integration-clients/${client.id}`,
      `/integration-clients/?search=${encodeURIComponent(client.name)}`,
    ]) {
      const raw = await (
        await send("GET", path, { cookie: manager.cookie })
      ).text();
      expect(raw).toContain(client.id);
      expect(raw).not.toContain(client.token);
    }
  });

  test("addresses are kept in one spelling and without repeats", async () => {
    const client = await created({
      allowedIps: [
        "192.168.151.40",
        " 192.168.151.40 ",
        "0:0:0:0:0:0:0:1",
        "::1",
        "192.168.151.41",
      ],
    });
    expect(client.allowedIps).toEqual([
      "192.168.151.40",
      "::1",
      "192.168.151.41",
    ]);
  });

  test("a chosen range is kept as given; scopes are kept without repeats", async () => {
    const client = await created({
      validFrom: dayOffset(2),
      validUntil: dayOffset(30),
      scopes: ["employees:read", "employees:read"],
    });
    expect(client.validFrom).toBe(dayOffset(2));
    expect(client.validUntil).toBe(dayOffset(30));
    expect(client.scopes).toEqual(["employees:read"]);
  });
});

describe("who may register", () => {
  test("view and someone without the menu are 403, and nothing is written", async () => {
    const name = `${tag} Tertolak`;
    for (const who of [viewer, outsider]) {
      const response = await create({ name }, who);
      expect(response.status).toBe(403);
      // The `auth` plugin's own refusal: its body is `{ code, message }`.
      expect((await refusal(response)).code).toBe("forbidden");
    }
    expect((await mine()).filter((row) => row.name === name)).toEqual([]);
  });

  test("no session is 401, not 403: identity is judged before permission", async () => {
    const response = await create({}, null);
    expect(response.status).toBe(401);
    expect((await refusal(response)).code).toBe("unauthenticated");
  });
});

describe("refusals, before anything is written", () => {
  const nothingNew = async (name: string) =>
    expect((await mine()).filter((row) => row.name === name)).toEqual([]);

  test("a name a live client holds is a 422 name_taken on name, whatever the case", async () => {
    const name = `${tag} Unik`;
    await created({ name });
    for (const again of [name, name.toUpperCase()]) {
      const response = await create({ name: again });
      expect(response.status).toBe(422);
      const body = await refusal(response);
      expect(body).toMatchObject({ status: 422, code: "name_taken" });
      expect(body.errors?.[0]?.field).toBe("name");
    }
  });

  test("two registrations of one name at once: one wins, the other is name_taken, never a 500", async () => {
    const name = `${tag} Balapan`;
    const [x, y] = await Promise.all([create({ name }), create({ name })]);
    expect([x.status, y.status].sort()).toEqual([201, 422]);
    const loser = x.status === 422 ? x : y;
    expect((await refusal(loser)).code).toBe("name_taken");
  });

  test("a revoked client's name is free again", async () => {
    const name = `${tag} Ganti`;
    const first = await created({ name });
    await send("POST", `/integration-clients/${first.id}/revoke`, {
      cookie: manager.cookie,
    });
    expect((await create({ name })).status).toBe(201);
  });

  test("a blank name after trimming is a 400 invalid_name on name", async () => {
    const response = await create({ name: "   " });
    expect(response.status).toBe(400);
    const body = await refusal(response);
    expect(body).toMatchObject({ status: 400, code: "invalid_name" });
    expect(body.errors?.[0]?.field).toBe("name");
  });

  test("an address that is not an IP is a 400 invalid_ip on allowedIps", async () => {
    const name = `${tag} Alamat`;
    const response = await create({
      name,
      allowedIps: ["192.168.151.40", "server-hris"],
    });
    expect(response.status).toBe(400);
    const body = await refusal(response);
    expect(body).toMatchObject({ status: 400, code: "invalid_ip" });
    expect(body.errors?.[0]?.field).toBe("allowedIps");
    await nothingNew(name);
  });

  test("a date that is no real day is a 400 invalid_date on the date at fault", async () => {
    const end = await create({ validUntil: "2027-02-31" });
    expect(end.status).toBe(400);
    const endBody = await refusal(end);
    expect(endBody.code).toBe("invalid_date");
    expect(endBody.errors?.[0]?.field).toBe("validUntil");

    const start = await refusal(await create({ validFrom: "2027-02-31" }));
    expect(start.code).toBe("invalid_date");
    expect(start.errors?.[0]?.field).toBe("validFrom");
  });

  test("an end before the start is a 400 invalid_range on validUntil", async () => {
    const response = await create({
      validFrom: dayOffset(10),
      validUntil: dayOffset(5),
    });
    expect(response.status).toBe(400);
    const body = await refusal(response);
    expect(body.code).toBe("invalid_range");
    expect(body.errors?.[0]?.field).toBe("validUntil");
  });

  test("an end already past is a 422 already_ended on validUntil", async () => {
    const response = await create({
      validFrom: dayOffset(-30),
      validUntil: dayOffset(-1),
    });
    expect(response.status).toBe(422);
    const body = await refusal(response);
    expect(body.code).toBe("already_ended");
    expect(body.errors?.[0]?.field).toBe("validUntil");
  });

  test("what the schema refuses is a 422 validation_failed: no scope, an unknown scope, a date that is not a date, a name past its length, too many addresses", async () => {
    const addresses = (n: number) =>
      Array.from({ length: n }, (_, i) => `10.20.${Math.floor(i / 200)}.${i}`);
    for (const body of [
      { scopes: [] },
      { scopes: ["roster:write"] },
      { validUntil: "31/12/2026" },
      { name: "" },
      { name: "x".repeat(101) },
      { allowedIps: addresses(51) },
    ]) {
      const response = await create(body);
      expect(response.status).toBe(422);
      expect((await refusal(response)).code).toBe("validation_failed");
    }
    expect(
      (await created({ allowedIps: addresses(50) })).allowedIps
    ).toHaveLength(50);
  });

  test("a body that is no JSON is a 400", async () => {
    const response = await app.handle(
      new Request("http://localhost/integration-clients/", {
        method: "POST",
        headers: { cookie: manager.cookie, "content-type": "application/json" },
        body: "{not json",
      })
    );
    expect(response.status).toBe(400);
  });
});
