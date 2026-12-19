/**
 * The integration client list read: paged in the register's dialect, searched
 * by name, filtered by Status judged against the site date, ordered with the
 * latest change first and revoked clients last, and stamped only by an admin's
 * own changes (ADR-0012, ADR-0013). Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/integration/test/clients.list.test.ts
 *
 * Tests that fake the clock create their session after `setSystemTime`
 * (#138): a session older than the 12-hour cap at the faked time is deleted.
 */

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import type { AccessMode, MenuSlug } from "@universe/contracts";

import { localDate } from "@utils";
import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { integrationClientRoutes } from "../clients";
import { errorHandler } from "../../../plugins/error-handler";
import { IntegrationEmployeesModule } from "../employees/index";

const app = new Elysia()
  .use(errorHandler)
  .use(integrationClientRoutes)
  .use(IntegrationEmployeesModule);
const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Daftar ${uid()}`;

type Row = {
  id: string;
  name: string;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
};
type Page = { rows: Row[]; total: number; page: number; pageSize: number };

const made = { users: [] as string[], roles: [] as string[] };

async function makeUser(grants: { menu: MenuSlug; mode: AccessMode }[]) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-daftar-${uid()}`, name: tag, scope: "all" })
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

/** Seeds a client straight into the table, so its dates and stamps are exact. */
let seeded = 0;
async function seed(
  values: Partial<typeof ic.$inferInsert> & { name: string }
): Promise<string> {
  seeded += 1;
  const [row] = await db
    .insert(ic)
    .values({
      tokenHash: `zz-${uid()}-${seeded}-${crypto.randomUUID()}`,
      tokenPrefix: "uvk_zz",
      scopes: ["employees:read"],
      createdBy: manager.id,
      ...values,
    })
    .returning({ id: ic.id });
  return row!.id;
}

const list = async (query: string, cookie = manager.cookie) => {
  const response = await send("GET", `/integration-clients${query}`, {
    cookie,
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Page;
};
const names = (page: Page) => page.rows.map((r) => r.name);

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  manager = await makeUser([{ menu: "integrations", mode: "manage" }]);
});

afterEach(() => setSystemTime());

afterAll(async () => {
  setSystemTime();
  if (made.users.length) {
    await db.delete(ic).where(inArray(ic.createdBy, made.users));
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  }
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("paging", () => {
  const prefix = `${tag} pg`;
  beforeAll(async () => {
    for (let i = 0; i < 12; i++)
      await seed({ name: `${prefix} ${String(i).padStart(2, "0")}` });
  });
  const only = `?q=${encodeURIComponent(prefix)}`;

  test("answers rows, total, page and pageSize; the first page is 10 rows", async () => {
    const page = await list(only);
    expect(page).toMatchObject({ total: 12, page: 1, pageSize: 10 });
    expect(page.rows).toHaveLength(10);
  });

  test("the next page holds the rest and never repeats a row", async () => {
    const first = await list(only);
    const second = await list(`${only}&page=2`);
    expect(second.rows).toHaveLength(2);
    expect(second.total).toBe(12);
    const all = [...names(first), ...names(second)];
    expect(new Set(all).size).toBe(12);
  });

  test("the page size is the caller's, 5 here", async () => {
    const page = await list(`${only}&pageSize=5&page=3`);
    expect(page).toMatchObject({ total: 12, page: 3, pageSize: 5 });
    expect(page.rows).toHaveLength(2);
  });

  test("a page past the end answers no rows and the true total", async () => {
    const page = await list(`${only}&page=99`);
    expect(page).toMatchObject({ rows: [], total: 12, page: 99 });
  });

  test("there is no unbounded mode: a bare request is one default page", async () => {
    const response = await send("GET", "/integration-clients", {
      cookie: manager.cookie,
    });
    const page = (await response.json()) as Page;
    expect(page.pageSize).toBe(10);
    expect(page.rows.length).toBeLessThanOrEqual(10);
  });

  test("a page size of zero or a page of zero is refused", async () => {
    for (const bad of ["pageSize=0", "page=0"]) {
      const response = await send("GET", `/integration-clients?${bad}`, {
        cookie: manager.cookie,
      });
      expect(response.status).toBe(422);
    }
  });

  test("a viewer reads the page, someone without the menu does not", async () => {
    const viewer = await makeUser([{ menu: "integrations", mode: "view" }]);
    expect((await list(only, viewer.cookie)).total).toBe(12);
    const outsider = await makeUser([{ menu: "employees", mode: "manage" }]);
    const response = await send("GET", `/integration-clients${only}`, {
      cookie: outsider.cookie,
    });
    expect(response.status).toBe(403);
  });
});

describe("search", () => {
  test("matches the name, whatever the case, and nothing else", async () => {
    await seed({ name: `${tag} Payroll` });
    await seed({ name: `${tag} HRIS` });
    const found = await list(`?q=${encodeURIComponent(`${tag} payroll`)}`);
    expect(names(found)).toEqual([`${tag} Payroll`]);

    // The token prefix is not searched.
    const byPrefix = await list(`?q=${encodeURIComponent("uvk_zz")}`);
    expect(byPrefix.rows.filter((r) => r.name.startsWith(tag))).toEqual([]);
  });

  test("wildcards in the search mean themselves", async () => {
    await seed({ name: `${tag} 100% sure` });
    expect((await list(`?q=${encodeURIComponent(`${tag} 100%`)}`)).total).toBe(
      1
    );
    expect((await list(`?q=${encodeURIComponent(`${tag} _`)}`)).total).toBe(0);
  });
});

describe("order", () => {
  const prefix = `${tag} ord`;
  const only = `?q=${encodeURIComponent(prefix)}`;
  const at = (iso: string) => new Date(iso);

  test("revoked last, then latest change, latest creation, name, id", async () => {
    const created = at("2026-01-01T00:00:00Z");
    const idOfOld = await seed({
      name: `${prefix} old`,
      createdAt: created,
      updatedAt: created,
    });
    // Changed after being created: ahead of a younger client never changed.
    const idOfChanged = await seed({
      name: `${prefix} changed`,
      createdAt: created,
      updatedAt: at("2026-06-01T00:00:00Z"),
    });
    const idOfYoung = await seed({
      name: `${prefix} young`,
      createdAt: at("2026-03-01T00:00:00Z"),
      updatedAt: at("2026-03-01T00:00:00Z"),
    });
    // Same stamps as `young`: the name decides.
    await seed({
      name: `${prefix} a-tie`,
      createdAt: at("2026-03-01T00:00:00Z"),
      updatedAt: at("2026-03-01T00:00:00Z"),
    });
    // The most recently updated of all, but revoked: it goes last.
    await seed({
      name: `${prefix} revoked`,
      createdAt: created,
      updatedAt: at("2026-12-01T00:00:00Z"),
      revokedAt: at("2026-12-01T00:00:00Z"),
      revokedBy: manager.id,
    });

    const page = await list(only);
    expect(names(page)).toEqual([
      `${prefix} changed`,
      `${prefix} a-tie`,
      `${prefix} young`,
      `${prefix} old`,
      `${prefix} revoked`,
    ]);
    expect([idOfChanged, idOfYoung, idOfOld].every(Boolean)).toBe(true);
  });
});

describe("what stamps the update time", () => {
  const stampOf = async (id: string) =>
    (
      await db.select({ updatedAt: ic.updatedAt }).from(ic).where(eq(ic.id, id))
    )[0]!.updatedAt;
  const longAgo = new Date("2026-01-01T00:00:00Z");
  const post = (path: string, body?: unknown, method = "POST") =>
    send(
      method,
      `/integration-clients${path}`,
      { cookie: manager.cookie },
      body
    );
  const today = () => localDate(new Date());
  const inDays = (n: number) =>
    localDate(new Date(Date.now() + n * 86_400_000));

  /** A client made through the API, its stamp then wound back. */
  async function made1() {
    const response = await post("", {
      name: `${tag} stamp ${uid()}`,
      scopes: ["employees:read"],
    });
    expect(response.status).toBe(201);
    const client = (await response.json()) as { id: string; token: string };
    await db.update(ic).set({ updatedAt: longAgo }).where(eq(ic.id, client.id));
    return client;
  }

  test("creating a client stamps it", async () => {
    const response = await post("", {
      name: `${tag} stamp ${uid()}`,
      scopes: ["employees:read"],
    });
    const client = (await response.json()) as { id: string };
    expect((await stampOf(client.id)).getTime()).toBeGreaterThan(
      Date.now() - 60_000
    );
  });

  test("rotating the token stamps it", async () => {
    const client = await made1();
    const response = await post(`/${client.id}/rotate`, {
      validFrom: today(),
      validUntil: inDays(90),
    });
    expect(response.status).toBe(200);
    expect((await stampOf(client.id)).getTime()).toBeGreaterThan(
      longAgo.getTime()
    );
  });

  test("revoking stamps it", async () => {
    const client = await made1();
    expect((await post(`/${client.id}/revoke`)).status).toBe(200);
    expect((await stampOf(client.id)).getTime()).toBeGreaterThan(
      longAgo.getTime()
    );
  });

  test("editing it stamps it", async () => {
    const client = await made1();
    const response = await post(
      `/${client.id}`,
      { validFrom: today(), validUntil: inDays(90) },
      "PATCH"
    );
    expect(response.status).toBe(200);
    expect((await stampOf(client.id)).getTime()).toBeGreaterThan(
      longAgo.getTime()
    );
  });

  test("a service's own read touches last use and leaves the stamp alone", async () => {
    const client = await made1();
    const read = await send("GET", "/integrations/employees?limit=1", {
      authorization: `Bearer ${client.token}`,
    });
    expect(read.status).toBe(200);

    // The touch is fire-and-forget: wait for it before judging.
    const touched = async () =>
      (
        await db
          .select({ lastUsedAt: ic.lastUsedAt })
          .from(ic)
          .where(eq(ic.id, client.id))
      )[0]!.lastUsedAt;
    for (let i = 0; i < 40 && !(await touched()); i++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await touched()).not.toBeNull();
    expect((await stampOf(client.id)).getTime()).toBe(longAgo.getTime());
  });

  test("a stamped client moves to the top of the list", async () => {
    const quiet = await made1();
    const other = await made1();
    await post(`/${quiet.id}/rotate`, {
      validFrom: today(),
      validUntil: inDays(90),
    });
    const page = await list(`?q=${encodeURIComponent(`${tag} stamp`)}`);
    const ids = page.rows.map((r) => r.id);
    expect(ids.indexOf(quiet.id)).toBeLessThan(ids.indexOf(other.id));
  });
});

describe("Status, judged against the site date", () => {
  /** Noon on a fixed local day, so `localDate` is the same in any zone. */
  const NOW = new Date(2027, 5, 15, 12, 0, 0);
  const day = (offset: number) => {
    const d = new Date(2027, 5, 15 + offset, 12, 0, 0);
    return localDate(d);
  };
  const prefix = `${tag} stat:`;
  const only = (status: string) =>
    `?q=${encodeURIComponent(prefix)}&status=${status}`;
  const ids: Record<string, string> = {};
  let viewer = "";

  beforeAll(async () => {
    // Today is 2027-06-15; every start is long past unless a case says not.
    const far = day(-100);
    const cases: [string, string, string | null, boolean?][] = [
      ["no end", far, null],
      ["start day", day(0), day(60)],
      ["day before start", day(1), day(60)],
      ["fifteen days left", far, day(15)],
      ["fourteen days left", far, day(14)],
      ["last day", far, day(0)],
      ["day after end", far, day(-1)],
      ["revoked future", day(1), day(60), true],
      ["revoked ended", far, day(-5), true],
      ["revoked live", far, null, true],
    ];
    for (const [name, validFrom, validUntil, revoked] of cases)
      ids[name] = await seed({
        name: `${prefix} ${name}`,
        validFrom,
        validUntil,
        ...(revoked ? { revokedAt: new Date(), revokedBy: manager.id } : {}),
      });
  });

  /** A fresh session at the faked time, as #138 asks. */
  const readAt = async (status: string) => {
    setSystemTime(NOW);
    viewer = (await makeUser([{ menu: "integrations", mode: "view" }])).cookie;
    return (await list(only(status), viewer)).rows.map((r) =>
      r.name.slice(prefix.length + 1)
    );
  };
  const sorted = (xs: string[]) => [...xs].sort();

  test("active: started, and more than fourteen days from its end or open-ended", async () => {
    expect(sorted(await readAt("in.active"))).toEqual(
      sorted(["no end", "start day", "fifteen days left"])
    );
  });

  test("ending: from fourteen days before the end through the last day", async () => {
    expect(sorted(await readAt("in.ending"))).toEqual(
      sorted(["fourteen days left", "last day"])
    );
  });

  test("scheduled: the day before the start, not the start day", async () => {
    expect(await readAt("in.scheduled")).toEqual(["day before start"]);
  });

  test("expired: the day after the end, not the last day", async () => {
    expect(await readAt("in.expired")).toEqual(["day after end"]);
  });

  test("revoked overrides the dates, whatever they say", async () => {
    expect(sorted(await readAt("in.revoked"))).toEqual(
      sorted(["revoked future", "revoked ended", "revoked live"])
    );
  });

  test("several values are any of; none of is the rest", async () => {
    expect(sorted(await readAt("in.ending,expired"))).toEqual(
      sorted(["fourteen days left", "last day", "day after end"])
    );
    const rest = await readAt("notin.active,ending,scheduled,expired");
    expect(sorted(rest)).toEqual(
      sorted(["revoked future", "revoked ended", "revoked live"])
    );
  });

  test("the total counts the filtered set, not the page", async () => {
    setSystemTime(NOW);
    viewer = (await makeUser([{ menu: "integrations", mode: "view" }])).cookie;
    const page = await list(`${only("in.revoked")}&pageSize=5`, viewer);
    expect(page.total).toBe(3);
    const none = await list(`${only("notin.revoked")}&pageSize=5`, viewer);
    expect(none.total).toBe(7);
  });

  test("a malformed or unknown Status is ignored", async () => {
    setSystemTime(NOW);
    viewer = (await makeUser([{ menu: "integrations", mode: "view" }])).cookie;
    expect((await list(only("nonsense"), viewer)).total).toBe(10);
    expect((await list(only("in.bogus"), viewer)).total).toBe(10);
  });

  test("the date moves the answer: a day later the last day has expired", async () => {
    setSystemTime(new Date(2027, 5, 16, 12, 0, 0));
    viewer = (await makeUser([{ menu: "integrations", mode: "view" }])).cookie;
    const page = await list(only("in.expired"), viewer);
    expect(
      sorted(page.rows.map((r) => r.name.slice(prefix.length + 1)))
    ).toEqual(sorted(["last day", "day after end"]));
    expect(ids["last day"]).toBeTruthy();
  });
});
