/**
 * The integration client list over HTTP (#314): the envelope and its page, the
 * search over the name, the Status filter judged against the site date, the
 * sorts and the default order (revoked last), the access check, and the
 * refusals (an unknown filter key or an unreadable status is a 400, a sort the
 * list does not have a 422). The partition of the five Statuses is the
 * repository's test; here the route proves it reaches the filter.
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
import { inArray } from "drizzle-orm";
import type { AccessMode, MenuSlug } from "@universe/contracts";

import { localDate } from "@utils";
import { createSession, SESSION_COOKIE } from "../../../auth/service";
import { db, schema } from "../../../../db/index";
import { redis } from "../../../../libs/redis";
import { errorHandler } from "../../../../plugins/error-handler";
import { ClientsModule } from "../index";

const app = new Elysia().use(errorHandler).use(ClientsModule);
const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Daftar ${uid()}`;
const made = { users: [] as string[], roles: [] as string[] };

type Row = {
  id: string;
  name: string;
  tokenPrefix: string;
  validFrom: string;
  validUntil: string | null;
  revokedAt: string | null;
};
type Page = {
  status: number;
  success: boolean;
  message: string;
  data: {
    data: Row[];
    meta: { page: number; limit: number; totalCount: number };
  };
};
type Refusal = { status: number; success: boolean; code: string };

async function makeUser(grants: { menu: MenuSlug; mode: AccessMode }[]) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-daftar-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  if (grants.length)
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

const send = (path: string, cookie?: string) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      headers: cookie ? { cookie } : {},
    })
  );

let manager = { id: "", cookie: "" };
let viewer = { id: "", cookie: "" };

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

const list = async (query: string, cookie = viewer.cookie) => {
  const response = await send(`/integration-clients/?${query}`, cookie);
  expect(response.status).toBe(200);
  return (await response.json()) as Page;
};
const names = (page: Page, prefix: string) =>
  page.data.data.map((row) => row.name.replace(`${prefix} `, ""));

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  manager = await makeUser([{ menu: "integrations", mode: "manage" }]);
  viewer = await makeUser([{ menu: "integrations", mode: "view" }]);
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

describe("the envelope and paging", () => {
  const prefix = `${tag} pg`;
  const only = `search=${encodeURIComponent(prefix)}`;
  beforeAll(async () => {
    for (let i = 0; i < 12; i++)
      await seed({ name: `${prefix} ${String(i).padStart(2, "0")}` });
  });

  test("answers { data, meta } in the envelope, the first page is the default size", async () => {
    const page = await list(only);
    expect(page).toMatchObject({ status: 200, success: true });
    expect(page.data.meta).toEqual({ page: 1, limit: 10, totalCount: 12 });
    expect(page.data.data).toHaveLength(10);
  });

  test("the next page holds the rest and never repeats a row", async () => {
    const first = await list(only);
    const second = await list(`${only}&page=2`);
    expect(second.data.data).toHaveLength(2);
    expect(second.data.meta.totalCount).toBe(12);
    const all = [...names(first, tag), ...names(second, tag)];
    expect(new Set(all).size).toBe(12);
  });

  test("the page size is the caller's, 5 here", async () => {
    const page = await list(`${only}&perPage=5&page=3`);
    expect(page.data.meta).toEqual({ page: 3, limit: 5, totalCount: 12 });
    expect(page.data.data).toHaveLength(2);
  });

  test("a page past the end answers no rows and the true total", async () => {
    const page = await list(`${only}&page=99`);
    expect(page.data.data).toEqual([]);
    expect(page.data.meta).toMatchObject({ page: 99, totalCount: 12 });
  });

  test("a page or a page size of zero is refused", async () => {
    for (const bad of ["perPage=0", "page=0"]) {
      const response = await send(
        `/integration-clients/?${bad}`,
        viewer.cookie
      );
      expect(response.status).toBe(422);
    }
  });

  test("a row carries the client's fields and never the token or its hash", async () => {
    const response = await send(`/integration-clients/?${only}`, viewer.cookie);
    const raw = await response.text();
    const row = (JSON.parse(raw) as Page).data.data[0]!;
    expect(Object.keys(row).sort()).toEqual(
      [
        "allowedIps",
        "createdAt",
        "createdByName",
        "id",
        "lastUsedAt",
        "name",
        "revokedAt",
        "revokedByName",
        "scopes",
        "tokenPrefix",
        "validFrom",
        "validUntil",
      ].sort()
    );
    expect(raw).not.toContain("tokenHash");
    expect(raw).not.toContain("token_hash");
    expect(raw).not.toMatch(/zz-[0-9a-f]{8}-/);
  });
});

describe("access", () => {
  test("view reads the list; someone without the menu is 403; no session is 401", async () => {
    const outsider = await makeUser([{ menu: "employees", mode: "manage" }]);
    expect((await send("/integration-clients/", viewer.cookie)).status).toBe(
      200
    );
    const refused = await send("/integration-clients/", outsider.cookie);
    expect(refused.status).toBe(403);
    expect(((await refused.json()) as Refusal).code).toBe("forbidden");
    const anonymous = await send("/integration-clients/");
    expect(anonymous.status).toBe(401);
  });
});

describe("search", () => {
  test("matches the name, whatever the case, and nothing else", async () => {
    await seed({ name: `${tag} Payroll` });
    await seed({ name: `${tag} HRIS` });
    const found = await list(`search=${encodeURIComponent(`${tag} payroll`)}`);
    expect(names(found, tag)).toEqual(["Payroll"]);

    // The token prefix is not searched.
    const byPrefix = await list(`search=${encodeURIComponent("uvk_zz")}`);
    expect(byPrefix.data.data.filter((r) => r.name.startsWith(tag))).toEqual(
      []
    );
  });

  test("wildcards in the search mean themselves", async () => {
    await seed({ name: `${tag} 100% sure` });
    const percent = await list(`search=${encodeURIComponent(`${tag} 100%`)}`);
    expect(percent.data.meta.totalCount).toBe(1);
    const underscore = await list(`search=${encodeURIComponent(`${tag} _`)}`);
    expect(underscore.data.meta.totalCount).toBe(0);
  });
});

describe("order and sorts", () => {
  const prefix = `${tag} ord`;
  const only = `search=${encodeURIComponent(prefix)}`;
  const at = (iso: string) => new Date(iso);

  beforeAll(async () => {
    const created = at("2026-01-01T00:00:00Z");
    await seed({
      name: `${prefix} old`,
      createdAt: created,
      updatedAt: created,
    });
    // Changed after being created: ahead of a younger client never changed.
    await seed({
      name: `${prefix} changed`,
      createdAt: created,
      updatedAt: at("2026-06-01T00:00:00Z"),
    });
    await seed({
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
  });

  test("by default: revoked last, then latest change, latest creation, name, id", async () => {
    expect(names(await list(only), prefix)).toEqual([
      "changed",
      "a-tie",
      "young",
      "old",
      "revoked",
    ]);
  });

  test("sort=name follows sortDirection; absent, the list's own direction (desc)", async () => {
    expect(
      names(await list(`${only}&sort=name&sortDirection=asc`), prefix)
    ).toEqual(["a-tie", "changed", "old", "revoked", "young"]);
    expect(names(await list(`${only}&sort=name`), prefix)).toEqual([
      "young",
      "revoked",
      "old",
      "changed",
      "a-tie",
    ]);
  });

  test("an unknown sort is a 422", async () => {
    const response = await send(
      `/integration-clients/?${only}&sort=tokenPrefix`,
      viewer.cookie
    );
    expect(response.status).toBe(422);
    expect(((await response.json()) as Refusal).code).toBe("validation_failed");
  });
});

describe("filter[status], judged against the site date", () => {
  /** Noon on a fixed local day, so `localDate` is the same in any zone. */
  const NOW = new Date(2027, 5, 15, 12, 0, 0);
  const day = (offset: number) =>
    localDate(new Date(2027, 5, 15 + offset, 12, 0, 0));
  const prefix = `${tag} stat:`;
  const only = (status: string) =>
    `search=${encodeURIComponent(prefix)}&filter[status]=${status}`;

  beforeAll(async () => {
    const far = day(-100);
    const cases: [string, string, string | null, boolean?][] = [
      ["no end", far, null],
      ["fourteen days left", far, day(14)],
      ["day before start", day(1), day(60)],
      ["day after end", far, day(-1)],
      ["revoked live", far, null, true],
    ];
    for (const [name, validFrom, validUntil, revoked] of cases)
      await seed({
        name: `${prefix} ${name}`,
        validFrom,
        validUntil,
        ...(revoked ? { revokedAt: new Date(), revokedBy: manager.id } : {}),
      });
  });

  /** A fresh session at the faked time: an older one is past its cap. */
  const readAt = async (status: string) => {
    setSystemTime(NOW);
    const reader = await makeUser([{ menu: "integrations", mode: "view" }]);
    const page = await list(only(status), reader.cookie);
    return names(page, prefix).sort();
  };

  test("in.<status> keeps those; the five are Aktif, Segera habis, Terjadwal, Kedaluwarsa, Dicabut", async () => {
    expect(await readAt("in.active")).toEqual(["no end"]);
    expect(await readAt("in.ending")).toEqual(["fourteen days left"]);
    expect(await readAt("in.scheduled")).toEqual(["day before start"]);
    expect(await readAt("in.expired")).toEqual(["day after end"]);
    expect(await readAt("in.revoked")).toEqual(["revoked live"]);
  });

  test("several values are any of; notin is the rest; the total counts the set", async () => {
    expect(await readAt("in.ending,expired")).toEqual([
      "day after end",
      "fourteen days left",
    ]);
    setSystemTime(NOW);
    const reader = await makeUser([{ menu: "integrations", mode: "view" }]);
    const rest = await list(
      `${only("notin.revoked")}&perPage=2`,
      reader.cookie
    );
    expect(rest.data.meta.totalCount).toBe(4);
    expect(rest.data.data).toHaveLength(2);
  });

  test("an unreadable status or an unknown one is a 400; so is a filter key the list lacks", async () => {
    for (const query of [
      only("nonsense"),
      only("in.bogus"),
      "filter[name]=contains.x",
    ]) {
      const response = await send(
        `/integration-clients/?${query}`,
        viewer.cookie
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as Refusal;
      expect(body).toMatchObject({ status: 400, success: false });
    }
  });
});
