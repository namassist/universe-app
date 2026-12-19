/**
 * The integration API's refusals, as another service reads them.
 *
 * What must hold: every refusal is thrown into the error envelope, with the
 * `code`, `message` and HTTP status it always had; identity is judged before
 * permission and permission before the budget; the dates of a token are
 * inclusive at both ends; an address is compared in one spelling; and the log
 * says who was refused without ever holding the token or the query string.
 *
 * Tokens are real: made through the repository, as the admin's screen does.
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
import { inArray, sql } from "drizzle-orm";
import type { IntegrationScope } from "@universe/contracts";
import { logger } from "@logger";
import { IntegrationClientRepository } from "@repositories";
import { hashToken, localDate, mintToken } from "@utils";

import { db, schema } from "../../../../db/index";
import { env } from "../../../../env";
import { redis } from "../../../../libs/redis";
import { errorHandler } from "../../../../plugins/error-handler";
import { IntegrationEmployeesModule } from "../index";

const app = new Elysia().use(errorHandler).use(IntegrationEmployeesModule);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Tolak ${uid()}`;

const made = {
  clients: [] as string[],
  users: [] as string[],
  roles: [] as string[],
};
let adminId = "";
const trustProxyBefore = process.env.TRUST_PROXY;

const today = () => localDate(new Date());
const dayOffset = (days: number) =>
  localDate(new Date(Date.now() + days * 86_400_000));

async function addClient(
  options: {
    scopes?: IntegrationScope[];
    allowedIps?: string[];
    validFrom?: string;
    validUntil?: string | null;
  } = {}
) {
  const minted = mintToken();
  const row = await IntegrationClientRepository().create({
    name: `${tag} ${uid()}`,
    tokenHash: minted.hash,
    tokenPrefix: minted.prefix,
    scopes: options.scopes ?? ["employees:read"],
    allowedIps: options.allowedIps ?? [],
    validFrom: options.validFrom ?? today(),
    validUntil: options.validUntil ?? null,
    createdBy: adminId,
  });
  made.clients.push(row.id);
  return { id: row.id, name: row.name, token: minted.token };
}

/** Spends this minute's budget and the next one's, so a test cannot straddle. */
async function spendBudget(clientId: string) {
  const minute = Math.floor(Date.now() / 60_000);
  for (const m of [minute, minute + 1])
    await redis.set(
      `integration:rate:${clientId}:${m}`,
      env.INTEGRATION_RATE_PER_MINUTE,
      "EX",
      120
    );
}

/** Polls for the outcome of a detached write, for at most two seconds. */
async function eventually(done: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the detached write did not land in time");
}

const get = (path: string, headers: Record<string, string> = {}) =>
  app.handle(new Request(`http://localhost${path}`, { headers }));
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const LIST = "/integrations/employees?limit=1";

async function refusal(response: Response) {
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-tolak-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  const [admin] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: `${tag} admin`,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  adminId = admin!.id;
  made.users.push(adminId);
});

afterAll(async () => {
  if (trustProxyBefore === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = trustProxyBefore;
  if (made.clients.length)
    await db
      .delete(schema.integrationClients)
      .where(inArray(schema.integrationClients.id, made.clients));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("the body of each refusal", () => {
  test("no token: 401 unauthenticated", async () => {
    expect(await refusal(await get(LIST))).toEqual({
      status: 401,
      body: {
        status: 401,
        success: false,
        code: "unauthenticated",
        message: "Token integrasi tidak valid",
        data: null,
      },
    });
  });

  test("an unknown token is the same 401", async () => {
    const answer = await refusal(await get(LIST, bearer(mintToken().token)));
    expect(answer.status).toBe(401);
    expect(answer.body).toMatchObject({ code: "unauthenticated", data: null });
  });

  test("a revoked token is the same 401", async () => {
    const client = await addClient();
    await IntegrationClientRepository().revoke(client.id, adminId);
    const answer = await refusal(await get(LIST, bearer(client.token)));
    expect(answer.status).toBe(401);
    expect(answer.body).toMatchObject({ code: "unauthenticated" });
  });

  test("a token past its end: 401 token_expired", async () => {
    const client = await addClient({
      validFrom: dayOffset(-30),
      validUntil: dayOffset(-1),
    });
    expect(await refusal(await get(LIST, bearer(client.token)))).toEqual({
      status: 401,
      body: {
        status: 401,
        success: false,
        code: "token_expired",
        message:
          "Token integrasi sudah kedaluwarsa — minta admin memperpanjang",
        data: null,
      },
    });
  });

  test("a token before its start: 401 token_not_yet_valid", async () => {
    const client = await addClient({ validFrom: dayOffset(1) });
    expect(await refusal(await get(LIST, bearer(client.token)))).toEqual({
      status: 401,
      body: {
        status: 401,
        success: false,
        code: "token_not_yet_valid",
        message: "Token integrasi belum berlaku — tanggal mulainya belum tiba",
        data: null,
      },
    });
  });

  test("a token without the scope: 403 forbidden", async () => {
    const client = await addClient({ scopes: [] });
    expect(await refusal(await get(LIST, bearer(client.token)))).toEqual({
      status: 403,
      body: {
        status: 403,
        success: false,
        code: "forbidden",
        message: "Token ini tidak diberi akses ke data ini",
        data: null,
      },
    });
  });

  test("an address outside the list: 403 ip_not_allowed", async () => {
    const client = await addClient({ allowedIps: ["192.0.2.10"] });
    expect(await refusal(await get(LIST, bearer(client.token)))).toEqual({
      status: 403,
      body: {
        status: 403,
        success: false,
        code: "ip_not_allowed",
        message: "Alamat ini tidak diizinkan memakai token ini",
        data: null,
      },
    });
  });

  test("over the budget: 429 rate_limited, told how long to wait", async () => {
    const client = await addClient();
    await spendBudget(client.id);
    const response = await get(LIST, bearer(client.token));

    expect(await refusal(response)).toEqual({
      status: 429,
      body: {
        status: 429,
        success: false,
        code: "rate_limited",
        message: "Terlalu banyak permintaan — coba lagi sebentar",
        data: null,
      },
    });
    const wait = Number(response.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(60);
  });

  test("an unknown NIK: 404 not_found, on the record and on the photo", async () => {
    const client = await addClient();
    for (const path of [
      "/integrations/employees/tidak-ada",
      "/integrations/employees/tidak-ada/photo",
    ])
      expect(await refusal(await get(path, bearer(client.token)))).toEqual({
        status: 404,
        body: {
          status: 404,
          success: false,
          code: "not_found",
          message: "Karyawan tidak ditemukan",
          data: null,
        },
      });
  });

  test("a query out of bounds: 422 validation_failed with its fields", async () => {
    const client = await addClient();
    const answer = await refusal(
      await get("/integrations/employees?limit=5000", bearer(client.token))
    );
    expect(answer.status).toBe(422);
    expect(answer.body).toMatchObject({
      status: 422,
      success: false,
      code: "validation_failed",
    });
    expect(
      (answer.body as { errors: unknown[] }).errors.length
    ).toBeGreaterThan(0);
  });
});

describe("the order of refusal", () => {
  test("a token that is no one's is 401 even when the budget of others is spent", async () => {
    const answer = await refusal(
      await get(LIST, { authorization: "Bearer uvk_not-a-token" })
    );
    expect(answer.body).toMatchObject({ code: "unauthenticated" });
  });

  test("an expired token without the scope is 401, not 403", async () => {
    const client = await addClient({
      scopes: [],
      validFrom: dayOffset(-30),
      validUntil: dayOffset(-1),
    });
    const answer = await refusal(await get(LIST, bearer(client.token)));
    expect(answer.status).toBe(401);
    expect(answer.body).toMatchObject({ code: "token_expired" });
  });

  test("a missing scope is 403 before the address is judged", async () => {
    const client = await addClient({
      scopes: [],
      allowedIps: ["192.0.2.10"],
    });
    const answer = await refusal(await get(LIST, bearer(client.token)));
    expect(answer.status).toBe(403);
    expect(answer.body).toMatchObject({ code: "forbidden" });
  });

  test("a wrong address is 403, not 429, however empty the budget", async () => {
    const client = await addClient({ allowedIps: ["192.0.2.10"] });
    await spendBudget(client.id);
    const response = await get(LIST, bearer(client.token));
    expect(response.status).toBe(403);
    expect(response.headers.get("retry-after")).toBeNull();
  });

  test("a refusal before the budget takes nothing from it", async () => {
    const client = await addClient({ scopes: [] });
    await get(LIST, bearer(client.token));
    const minute = Math.floor(Date.now() / 60_000);
    expect(
      await redis.get(`integration:rate:${client.id}:${minute}`)
    ).toBeNull();
  });
});

describe("when Redis is down", () => {
  test("the budget cannot be read, so a valid token gets no data: 500, never served unlimited", async () => {
    const client = await addClient();
    // The shared connection is really closed, then opened again: nothing is
    // faked, so the failure is the one an outage produces.
    redis.disconnect();
    let response: Response;
    try {
      response = await get(LIST, bearer(client.token));
    } finally {
      await redis.connect();
    }

    expect(response.status).toBe(500);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ status: 500, success: false, data: null });
    expect(body).not.toHaveProperty("page");
    expect(body).not.toHaveProperty("total");

    // And once Redis is back, the same token reads again.
    expect((await get(LIST, bearer(client.token))).status).toBe(200);
  });
});

describe("the dates of a token", () => {
  test("the first day itself works", async () => {
    const client = await addClient({ validFrom: today() });
    expect((await get(LIST, bearer(client.token))).status).toBe(200);
  });

  test("the day before the first day does not", async () => {
    const client = await addClient({ validFrom: dayOffset(1) });
    expect((await get(LIST, bearer(client.token))).status).toBe(401);
  });

  test("the last day itself works", async () => {
    const client = await addClient({
      validFrom: dayOffset(-5),
      validUntil: today(),
    });
    expect((await get(LIST, bearer(client.token))).status).toBe(200);
  });

  test("the day after the last day does not", async () => {
    const client = await addClient({
      validFrom: dayOffset(-5),
      validUntil: dayOffset(-1),
    });
    expect((await get(LIST, bearer(client.token))).status).toBe(401);
  });
});

describe("the address of the caller", () => {
  beforeAll(() => {
    process.env.TRUST_PROXY = "true";
  });

  const from = (token: string, address: string) => ({
    ...bearer(token),
    "x-forwarded-for": address,
  });

  test("an address on the list is let in", async () => {
    const client = await addClient({ allowedIps: ["192.0.2.10"] });
    expect((await get(LIST, from(client.token, "192.0.2.10"))).status).toBe(
      200
    );
  });

  test("an address not on the list is 403", async () => {
    const client = await addClient({ allowedIps: ["192.0.2.10"] });
    const response = await get(LIST, from(client.token, "192.0.2.11"));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ip_not_allowed" });
  });

  test("an IPv4 address spelled as IPv4-mapped IPv6 is the same address", async () => {
    const client = await addClient({ allowedIps: ["192.0.2.10"] });
    for (const spelled of ["::ffff:192.0.2.10", "::ffff:c000:20a"])
      expect((await get(LIST, from(client.token, spelled))).status).toBe(200);
  });

  test("an IPv4-mapped address outside the list is still 403", async () => {
    const client = await addClient({ allowedIps: ["192.0.2.10"] });
    const response = await get(LIST, from(client.token, "::ffff:192.0.2.99"));
    expect(response.status).toBe(403);
  });

  test("a list holding the mapped spelling admits the plain address", async () => {
    const client = await addClient({ allowedIps: ["::ffff:192.0.2.10"] });
    expect((await get(LIST, from(client.token, "192.0.2.10"))).status).toBe(
      200
    );
  });

  test("a caller whose address is unknown is refused by a restricted client", async () => {
    const client = await addClient({ allowedIps: ["192.0.2.10"] });
    expect((await get(LIST, bearer(client.token))).status).toBe(403);
  });
});

describe("the log", () => {
  let written: string[] = [];
  const quietLevel = logger.level;
  let stdout: ReturnType<typeof spyOn<typeof process.stdout, "write">>;

  beforeEach(() => {
    written = [];
    logger.level = "info";
    stdout = spyOn(process.stdout, "write").mockImplementation(((
      chunk: string | Uint8Array
    ) => {
      written.push(String(chunk));
      return true;
    }) as typeof process.stdout.write);
  });

  afterEach(() => {
    stdout.mockRestore();
    logger.level = quietLevel;
  });

  const lines = () =>
    written
      .join("")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as Record<string, unknown>);

  test("a read names the client, the method, the path and the address", async () => {
    process.env.TRUST_PROXY = "true";
    const client = await addClient();
    await get("/integrations/employees/tidak-ada?q=rahasia", {
      ...bearer(client.token),
      "x-forwarded-for": "192.0.2.77",
    });

    const read = lines().find((line) => line.msg === "integration request");
    expect(read).toMatchObject({
      client: client.name,
      method: "GET",
      path: "/integrations/employees/tidak-ada",
      ip: "192.0.2.77",
    });
  });

  test("a refusal is a fixed message with the client and the code as fields", async () => {
    const client = await addClient({ scopes: [] });
    await get(LIST, bearer(client.token));

    const line = lines().find((l) => l.msg === "integration request refused");
    expect(line).toMatchObject({
      client: client.name,
      method: "GET",
      path: "/integrations/employees",
      status: 403,
      code: "forbidden",
    });
  });

  test("a refusal before the client is known has no client", async () => {
    await get(LIST);
    const line = lines().find((l) => l.msg === "integration request refused");
    expect(line).toMatchObject({ status: 401, code: "unauthenticated" });
    expect(line).not.toHaveProperty("client");
  });

  test("never holds the token, its hash or the query string", async () => {
    const client = await addClient();
    await get(
      "/integrations/employees?q=rahasia&limit=1",
      bearer(client.token)
    );
    await get("/integrations/employees?q=rahasia", bearer(`${client.token}x`));
    const bad = await addClient({ scopes: [] });
    await get("/integrations/employees?q=rahasia", bearer(bad.token));

    const raw = written.join("");
    expect(raw).not.toBe("");
    for (const secret of [
      client.token,
      bad.token,
      hashToken(client.token),
      "rahasia",
      "limit=1",
    ])
      expect(raw).not.toContain(secret);
  });

  test("a failed last-use stamp is logged, and the read still answers", async () => {
    const client = await addClient();
    // A real failure of the write itself: a trigger on this client's row that
    // refuses the update. The stamp is detached, so only the log tells.
    const fn = `zz_refuse_stamp_${uid()}`;
    await db.execute(
      sql.raw(`CREATE FUNCTION ${fn}() RETURNS trigger AS $$
        BEGIN RAISE EXCEPTION 'stamp refused'; END $$ LANGUAGE plpgsql`)
    );
    await db.execute(
      sql.raw(`CREATE TRIGGER ${fn} BEFORE UPDATE ON integration_clients
        FOR EACH ROW WHEN (OLD.id = '${client.id}') EXECUTE FUNCTION ${fn}()`)
    );
    try {
      const response = await get(LIST, bearer(client.token));
      expect(response.status).toBe(200);
      await eventually(() =>
        lines().some(
          (l) =>
            l.msg === "could not stamp the last use of an integration client"
        )
      );
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER ${fn} ON integration_clients`));
      await db.execute(sql.raw(`DROP FUNCTION ${fn}()`));
    }

    const line = lines().find(
      (l) => l.msg === "could not stamp the last use of an integration client"
    );
    expect(line).toMatchObject({ client: client.name });
  });
});
