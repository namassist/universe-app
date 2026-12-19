/**
 * The Integration client writes, asked of the repository itself (#312): the
 * create, the locked update that stamps only a real change, the conditional
 * rotate and revoke on a live client, and the once-a-minute last-use stamp.
 * What a write says (a boolean, the changes) is what the service reads; what
 * it stored is read back through the lookups.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { IntegrationClientRepository } from "@repositories";

import { db, isUniqueViolation, schema } from "../../../db/index";

const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Uji Tulis ${run}`;
const MISSING = "00000000-0000-4000-8000-000000000000";
const LIVE_NAME_INDEX = "integration_clients_live_name_idx";

const made = {
  users: [] as string[],
  roles: [] as string[],
  clients: [] as string[],
};
let adminId = "";
let otherAdminId = "";
let n = 0;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const newClient = (who: string) => ({
  name: `${tag} ${who}`,
  tokenHash: `zz-${run}-${who}-${crypto.randomUUID()}`,
  tokenPrefix: "uvk_ZZZZZZ",
  scopes: ["employees:read"],
  allowedIps: ["192.168.1.5"],
  validFrom: "2030-01-01",
  validUntil: "2030-12-31" as string | null,
  createdBy: adminId,
});

/** A stored client of the run, straight into the table. */
async function seed(who: string, extra: Partial<typeof ic.$inferInsert> = {}) {
  n += 1;
  const values = { ...newClient(`${who}${n}`), ...extra };
  const [row] = await db.insert(ic).values(values).returning({ id: ic.id });
  made.clients.push(row!.id);
  return { id: row!.id, ...values };
}

const stored = async (id: string) => {
  const [row] = await db.select().from(ic).where(eq(ic.id, id));
  return row!;
};

beforeAll(async () => {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-tulis-${run.toLowerCase()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  const users = await db
    .insert(schema.users)
    .values(
      ["satu", "dua"].map((who) => ({
        email: `zz-tulis-${who}-${run.toLowerCase()}@uji.local`,
        name: `${tag} ${who}`,
        passwordHash: "x",
        mustChangePassword: false,
        roleId: role!.id,
      }))
    )
    .returning({ id: schema.users.id });
  made.users.push(...users.map((u) => u.id));
  adminId = users[0]!.id;
  otherAdminId = users[1]!.id;
});

afterAll(async () => {
  if (made.clients.length)
    await db.delete(ic).where(inArray(ic.id, made.clients));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("create", () => {
  test("stores the client and answers the record without the hash", async () => {
    const values = newClient("baru");
    const record = await IntegrationClientRepository().create(values);
    made.clients.push(record.id);
    expect(record).toMatchObject({
      name: values.name,
      tokenPrefix: "uvk_ZZZZZZ",
      scopes: ["employees:read"],
      allowedIps: ["192.168.1.5"],
      validFrom: "2030-01-01",
      validUntil: "2030-12-31",
      createdBy: adminId,
      revokedAt: null,
      lastUsedAt: null,
    });
    expect(Object.keys(record)).not.toContain("tokenHash");
    expect((await stored(record.id)).tokenHash).toBe(values.tokenHash);
    expect(
      await IntegrationClientRepository().findLiveByTokenHash(values.tokenHash)
    ).toMatchObject({ id: record.id });
  });

  test("a second live client with the name is the live-name violation", async () => {
    const first = await seed("nama");
    const error = await IntegrationClientRepository()
      .create({ ...newClient("lain"), name: first.name.toUpperCase() })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(error, LIVE_NAME_INDEX)).toBe(true);
  });

  test("a revoked client's name can be used again", async () => {
    const old = await seed("pakai-ulang", {
      revokedAt: new Date(),
      revokedBy: adminId,
    });
    const record = await IntegrationClientRepository().create({
      ...newClient("pakai-ulang-baru"),
      name: old.name,
    });
    made.clients.push(record.id);
    expect(record.name).toBe(old.name);
  });

  test("in the caller's transaction, a rollback leaves nothing", async () => {
    const values = newClient("batal");
    await db
      .transaction(async (tx) => {
        await IntegrationClientRepository().create(values, tx);
        throw new Error("rollback");
      })
      .catch(() => undefined);
    expect(
      await IntegrationClientRepository().findLiveByName(values.name)
    ).toBeNull();
  });
});

describe("update", () => {
  const edit = (
    id: string,
    changes: Parameters<
      ReturnType<typeof IntegrationClientRepository>["update"]
    >[1]
  ) =>
    db.transaction((tx) =>
      IntegrationClientRepository().update(id, changes, tx)
    );

  test("writes what differs, says each old and new value, and stamps the change", async () => {
    const client = await seed("ubah", {
      updatedAt: new Date("2020-01-01T00:00:00Z"),
    });
    const changes = await edit(client.id, {
      name: `${client.name} baru`,
      scopes: ["employees:read"], // same: not a change
      allowedIps: ["10.0.0.1", "10.0.0.2"],
      validFrom: "2030-02-01",
      validUntil: null,
    });
    expect(changes).toEqual([
      { field: "name", from: client.name, to: `${client.name} baru` },
      {
        field: "allowedIps",
        from: ["192.168.1.5"],
        to: ["10.0.0.1", "10.0.0.2"],
      },
      { field: "validFrom", from: "2030-01-01", to: "2030-02-01" },
      { field: "validUntil", from: "2030-12-31", to: null },
    ]);
    const row = await stored(client.id);
    expect(row).toMatchObject({
      name: `${client.name} baru`,
      allowedIps: ["10.0.0.1", "10.0.0.2"],
      validFrom: "2030-02-01",
      validUntil: null,
      tokenHash: client.tokenHash,
    });
    expect(Date.now() - row.updatedAt.getTime()).toBeLessThan(60_000);
  });

  test("a change that changes nothing writes and stamps nothing", async () => {
    const client = await seed("sama", {
      updatedAt: new Date("2030-01-01T00:00:00Z"),
    });
    const changes = await edit(client.id, {
      name: client.name,
      scopes: ["employees:read"],
      allowedIps: ["192.168.1.5"],
      validFrom: "2030-01-01",
      validUntil: "2030-12-31",
    });
    expect(changes).toEqual([]);
    expect((await stored(client.id)).updatedAt).toEqual(
      new Date("2030-01-01T00:00:00Z")
    );
    expect(await edit(client.id, {})).toEqual([]);
  });

  test("the same addresses or scopes in another order are not a change", async () => {
    const client = await seed("urutan", {
      scopes: ["employees:read"],
      allowedIps: ["10.0.0.1", "10.0.0.2"],
    });
    expect(
      await edit(client.id, { allowedIps: ["10.0.0.2", "10.0.0.1"] })
    ).toEqual([]);
  });

  test("a client that is not there is null", async () => {
    expect(await edit(MISSING, { name: "x" })).toBeNull();
  });

  test("the row is locked until the caller's transaction ends, so the old values are the replaced ones", async () => {
    const client = await seed("kunci");
    const repository = IntegrationClientRepository();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let firstDone!: () => void;
    const firstWrote = new Promise<void>((resolve) => (firstDone = resolve));

    const first = db.transaction(async (tx) => {
      await repository.update(client.id, { name: `${client.name} A` }, tx);
      firstDone();
      await held;
    });
    await firstWrote;

    let secondDone = false;
    const second = db
      .transaction((tx) =>
        repository.update(client.id, { name: `${client.name} B` }, tx)
      )
      .then((changes) => {
        secondDone = true;
        return changes;
      });
    await sleep(150);
    expect(secondDone).toBe(false);

    release();
    await first;
    expect(await second).toEqual([
      { field: "name", from: `${client.name} A`, to: `${client.name} B` },
    ]);
  });

  test("a name a live client holds is the live-name violation", async () => {
    const taken = await seed("dipakai");
    const other = await seed("pemakai");
    const error = await edit(other.id, { name: taken.name }).catch(
      (e: unknown) => e
    );
    expect(isUniqueViolation(error, LIVE_NAME_INDEX)).toBe(true);
  });
});

describe("rotate", () => {
  const rotation = (who: string) => ({
    tokenHash: `zz-${run}-${who}-${crypto.randomUUID()}`,
    tokenPrefix: "uvk_NNNNNN",
    validFrom: "2031-01-01",
    validUntil: null as string | null,
  });

  test("on a live client swaps the token, sets the dates, clears the last use and stamps", async () => {
    const client = await seed("putar", {
      lastUsedAt: new Date("2030-03-03T00:00:00Z"),
      updatedAt: new Date("2030-01-01T00:00:00Z"),
    });
    const next = rotation("putar");
    expect(await IntegrationClientRepository().rotate(client.id, next)).toBe(
      true
    );
    const row = await stored(client.id);
    expect(row).toMatchObject({
      tokenHash: next.tokenHash,
      tokenPrefix: "uvk_NNNNNN",
      validFrom: "2031-01-01",
      validUntil: null,
      lastUsedAt: null,
      name: client.name,
      scopes: ["employees:read"],
      allowedIps: ["192.168.1.5"],
    });
    expect(Date.now() - row.updatedAt.getTime()).toBeLessThan(60_000);
    const repository = IntegrationClientRepository();
    expect(await repository.findLiveByTokenHash(client.tokenHash)).toBeNull();
    expect((await repository.findLiveByTokenHash(next.tokenHash))?.id).toBe(
      client.id
    );
  });

  test("on a revoked client matches nothing and changes nothing", async () => {
    const client = await seed("putar-cabut", {
      revokedAt: new Date("2030-02-01T00:00:00Z"),
      revokedBy: adminId,
    });
    expect(
      await IntegrationClientRepository().rotate(client.id, rotation("x"))
    ).toBe(false);
    expect((await stored(client.id)).tokenHash).toBe(client.tokenHash);
  });

  test("on a client that is not there matches nothing", async () => {
    expect(
      await IntegrationClientRepository().rotate(MISSING, rotation("y"))
    ).toBe(false);
  });

  test("in a rolled-back transaction the old token still stands", async () => {
    const client = await seed("putar-batal");
    await db
      .transaction(async (tx) => {
        await IntegrationClientRepository().rotate(
          client.id,
          rotation("z"),
          tx
        );
        throw new Error("rollback");
      })
      .catch(() => undefined);
    expect((await stored(client.id)).tokenHash).toBe(client.tokenHash);
  });
});

describe("revoke", () => {
  test("stamps who and when, and the change", async () => {
    const client = await seed("cabut", {
      updatedAt: new Date("2030-01-01T00:00:00Z"),
    });
    expect(
      await IntegrationClientRepository().revoke(client.id, otherAdminId)
    ).toBe(true);
    const row = await stored(client.id);
    expect(row.revokedBy).toBe(otherAdminId);
    expect(Date.now() - row.revokedAt!.getTime()).toBeLessThan(60_000);
    expect(Date.now() - row.updatedAt.getTime()).toBeLessThan(60_000);
    expect(
      await IntegrationClientRepository().findLiveByTokenHash(client.tokenHash)
    ).toBeNull();
  });

  test("a second revoke matches nothing and keeps the first one's stamp", async () => {
    const client = await seed("cabut-dua");
    const repository = IntegrationClientRepository();
    expect(await repository.revoke(client.id, adminId)).toBe(true);
    const first = await stored(client.id);
    expect(await repository.revoke(client.id, otherAdminId)).toBe(false);
    const after = await stored(client.id);
    expect(after.revokedBy).toBe(adminId);
    expect(after.revokedAt).toEqual(first.revokedAt);
  });

  test("two admins revoking at once: exactly one matches", async () => {
    const client = await seed("cabut-serentak");
    const repository = IntegrationClientRepository();
    const results = await Promise.all([
      repository.revoke(client.id, adminId),
      repository.revoke(client.id, otherAdminId),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test("a client that is not there matches nothing", async () => {
    expect(await IntegrationClientRepository().revoke(MISSING, adminId)).toBe(
      false
    );
  });
});

describe("touchLastUsed", () => {
  const T0 = new Date("2030-05-05T10:00:00Z");
  const after = (ms: number) => new Date(T0.getTime() + ms);

  test("stamps a client never used", async () => {
    const client = await seed("pakai");
    expect(
      await IntegrationClientRepository().touchLastUsed(client.id, T0)
    ).toBe(true);
    expect((await stored(client.id)).lastUsedAt).toEqual(T0);
  });

  test("at most once a minute: a second use within it stamps nothing", async () => {
    const client = await seed("semenit");
    const repository = IntegrationClientRepository();
    await repository.touchLastUsed(client.id, T0);
    expect(await repository.touchLastUsed(client.id, after(30_000))).toBe(
      false
    );
    expect(await repository.touchLastUsed(client.id, after(60_000))).toBe(
      false
    );
    expect((await stored(client.id)).lastUsedAt).toEqual(T0);
  });

  test("a use more than a minute after the last stamps again", async () => {
    const client = await seed("lewat-semenit");
    const repository = IntegrationClientRepository();
    await repository.touchLastUsed(client.id, T0);
    expect(await repository.touchLastUsed(client.id, after(60_001))).toBe(true);
    expect((await stored(client.id)).lastUsedAt).toEqual(after(60_001));
  });

  test("never stamps the admin's last change", async () => {
    const changed = new Date("2030-01-01T00:00:00Z");
    const client = await seed("tanpa-ubah", { updatedAt: changed });
    await IntegrationClientRepository().touchLastUsed(client.id, T0);
    expect((await stored(client.id)).updatedAt).toEqual(changed);
  });

  test("a client that is not there matches nothing", async () => {
    expect(await IntegrationClientRepository().touchLastUsed(MISSING, T0)).toBe(
      false
    );
  });
});
