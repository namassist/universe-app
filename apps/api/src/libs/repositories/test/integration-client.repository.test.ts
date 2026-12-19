/**
 * The Integration client lookups, asked of the repository itself (#312): the
 * detail, the record by id, the live client by name and the live client by
 * token hash. A miss is `null`; a revoked client is not "live"; and no row
 * carries the token hash.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { IntegrationClientRepository } from "@repositories";

import { db, schema } from "../../../db/index";

const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Uji Cari ${run}`;
const MISSING = "00000000-0000-4000-8000-000000000000";

const made = {
  users: [] as string[],
  roles: [] as string[],
  clients: [] as string[],
};
let creatorId = "";
let revokerId = "";
const live = {
  id: "",
  name: `${tag} Aktif`,
  hash: `zz-${run}-live-${crypto.randomUUID()}`,
};
const gone = {
  id: "",
  name: `${tag} Dicabut`,
  hash: `zz-${run}-gone-${crypto.randomUUID()}`,
};

beforeAll(async () => {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-cari-${run.toLowerCase()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  const users = await db
    .insert(schema.users)
    .values(
      ["pembuat", "pencabut"].map((who) => ({
        email: `zz-cari-${who}-${run.toLowerCase()}@uji.local`,
        name: `${tag} ${who}`,
        passwordHash: "x",
        mustChangePassword: false,
        roleId: role!.id,
      }))
    )
    .returning({ id: schema.users.id });
  made.users.push(...users.map((u) => u.id));
  creatorId = users[0]!.id;
  revokerId = users[1]!.id;

  const rows = await db
    .insert(ic)
    .values([
      {
        name: live.name,
        tokenHash: live.hash,
        tokenPrefix: "uvk_AAAAAA",
        scopes: ["employees:read"],
        allowedIps: ["192.168.1.5", "::1"],
        createdBy: creatorId,
        validFrom: "2030-01-01",
        validUntil: "2030-12-31",
      },
      {
        name: gone.name,
        tokenHash: gone.hash,
        tokenPrefix: "uvk_BBBBBB",
        scopes: ["employees:read"],
        createdBy: creatorId,
        revokedBy: revokerId,
        revokedAt: new Date("2030-02-01T00:00:00Z"),
      },
    ])
    .returning({ id: ic.id, name: ic.name });
  live.id = rows.find((r) => r.name === live.name)!.id;
  gone.id = rows.find((r) => r.name === gone.name)!.id;
  made.clients.push(live.id, gone.id);
});

afterAll(async () => {
  if (made.clients.length)
    await db.delete(ic).where(inArray(ic.id, made.clients));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("getDetail", () => {
  test("a live client, with its creator's name and no revoker", async () => {
    expect(await IntegrationClientRepository().getDetail(live.id)).toEqual({
      id: live.id,
      name: live.name,
      tokenPrefix: "uvk_AAAAAA",
      scopes: ["employees:read"],
      allowedIps: ["192.168.1.5", "::1"],
      createdByName: `${tag} pembuat`,
      createdAt: expect.any(String),
      lastUsedAt: null,
      validFrom: "2030-01-01",
      validUntil: "2030-12-31",
      revokedAt: null,
      revokedByName: null,
    });
  });

  test("a revoked client is served too, with who revoked it and when", async () => {
    const detail = await IntegrationClientRepository().getDetail(gone.id);
    expect(detail?.revokedAt).toBe("2030-02-01T00:00:00.000Z");
    expect(detail?.revokedByName).toBe(`${tag} pencabut`);
  });

  test("carries no token hash", async () => {
    const detail = await IntegrationClientRepository().getDetail(live.id);
    expect(Object.keys(detail!)).not.toContain("tokenHash");
    expect(JSON.stringify(detail)).not.toContain(live.hash);
  });

  test("an id that matches no client is null", async () => {
    expect(await IntegrationClientRepository().getDetail(MISSING)).toBeNull();
  });
});

describe("findById", () => {
  test("the record as stored, revoked or not, without the hash", async () => {
    const record = await IntegrationClientRepository().findById(gone.id);
    expect(record).toMatchObject({
      id: gone.id,
      name: gone.name,
      createdBy: creatorId,
      revokedBy: revokerId,
    });
    expect(record?.revokedAt).toEqual(new Date("2030-02-01T00:00:00Z"));
    expect(Object.keys(record!)).not.toContain("tokenHash");
    expect(await IntegrationClientRepository().findById(live.id)).toMatchObject(
      { id: live.id, revokedAt: null, validUntil: "2030-12-31" }
    );
  });

  test("an id that matches no client is null", async () => {
    expect(await IntegrationClientRepository().findById(MISSING)).toBeNull();
  });
});

describe("findLiveByName", () => {
  test("finds a live client whatever the case of the name", async () => {
    const found = await IntegrationClientRepository().findLiveByName(
      live.name.toUpperCase()
    );
    expect(found?.id).toBe(live.id);
    expect(Object.keys(found!)).not.toContain("tokenHash");
  });

  test("a revoked client's name is free: it is not found", async () => {
    expect(
      await IntegrationClientRepository().findLiveByName(gone.name)
    ).toBeNull();
  });

  test("leaves out the client being saved", async () => {
    expect(
      await IntegrationClientRepository().findLiveByName(live.name, live.id)
    ).toBeNull();
    expect(
      (await IntegrationClientRepository().findLiveByName(live.name, gone.id))
        ?.id
    ).toBe(live.id);
  });

  test("a name nobody holds is null; a part of a name is not the name", async () => {
    const repository = IntegrationClientRepository();
    expect(await repository.findLiveByName(`${tag} Tidak Ada`)).toBeNull();
    expect(await repository.findLiveByName(`${tag} Akti`)).toBeNull();
    expect(await repository.findLiveByName(`${tag} %`)).toBeNull();
  });
});

describe("findLiveByTokenHash", () => {
  test("a live client, with what the token check needs", async () => {
    const found = await IntegrationClientRepository().findLiveByTokenHash(
      live.hash
    );
    expect(found).toEqual({
      id: live.id,
      name: live.name,
      scopes: ["employees:read"],
      allowedIps: ["192.168.1.5", "::1"],
      validFrom: "2030-01-01",
      validUntil: "2030-12-31",
    });
  });

  test("a revoked client's token is not found", async () => {
    expect(
      await IntegrationClientRepository().findLiveByTokenHash(gone.hash)
    ).toBeNull();
  });

  test("a hash nobody holds is null", async () => {
    expect(
      await IntegrationClientRepository().findLiveByTokenHash("zz-no-such")
    ).toBeNull();
  });
});
