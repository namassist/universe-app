/**
 * The Integration client list's read, asked of the repository itself (#312):
 * the five Status values partitioning the clients against a site date the
 * caller passes, the last day of the ending window included, the name search,
 * the sorts and the default order, the page and its total, and the refusals.
 * Expected rows are this run's fixtures, named; every query searches for the
 * run's tag so other clients never enter a page.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { INTEGRATION_STATUSES } from "@universe/contracts";
import { BadRequestError } from "@errors";
import {
  IntegrationClientRepository,
  integrationClientDefaultSort,
  integrationClientFilterableFields,
  integrationClientSortableFields,
} from "@repositories";
import type { DatatableType } from "@types";

import { db, schema } from "../../../db/index";

const ic = schema.integrationClients;

const uid = () => crypto.randomUUID().slice(0, 6).toUpperCase();
const run = uid();
const tag = `ZZ Uji Klien ${run}`;
const nameOf = (who: string) => `${tag} ${who}`;

/** The site date every query is judged against: a Saturday no real token has. */
const TODAY = "2030-06-15";

const made = { users: [] as string[], clients: [] as string[] };
const roleIds: string[] = [];
const id = new Map<string, string>();
let creatorId = "";
let revokerId = "";

/** The run's clients a request lets through, by short name, in page order. */
async function seen(
  request: Partial<DatatableType> = {},
  today = TODAY
): Promise<string[]> {
  const page = await IntegrationClientRepository().findAll(
    { page: 1, perPage: 100, search: tag, filter: {}, ...request },
    today
  );
  return page.data.map((row) => row.name.replace(`${tag} `, ""));
}

const instant = (day: string) => new Date(`${day}T00:00:00Z`);

beforeAll(async () => {
  const roleName = `ZZ Peran Klien ${run}`;
  const [role] = await db
    .insert(schema.roles)
    .values({
      slug: `zz-klien-${run.toLowerCase()}`,
      name: roleName,
      scope: "all",
    })
    .returning({ id: schema.roles.id });
  const users = await db
    .insert(schema.users)
    .values(
      ["pembuat", "pencabut"].map((who) => ({
        email: `zz-klien-${who}-${run.toLowerCase()}@uji.local`,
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
  roleIds.push(role!.id);

  // who, validFrom, validUntil, revokedAt, created, last changed
  const clients: [
    string,
    string,
    string | null,
    string | null,
    string,
    string,
  ][] = [
    ["aktif-terbuka", "2030-01-01", null, null, "2030-01-01", "2030-03-01"],
    [
      "aktif-jauh",
      "2030-01-01",
      "2030-07-30",
      null,
      "2030-01-02",
      "2030-03-05",
    ],
    [
      "aktif-sehari-lewat-jendela",
      "2030-01-01",
      "2030-06-30",
      null,
      "2030-01-03",
      "2030-03-03",
    ],
    [
      "habis-hari-terakhir",
      "2030-01-01",
      "2030-06-29",
      null,
      "2030-01-04",
      "2030-03-04",
    ],
    [
      "habis-hari-ini",
      "2030-01-01",
      "2030-06-15",
      null,
      "2030-01-05",
      "2030-03-02",
    ],
    ["terjadwal", "2030-06-16", "2030-12-31", null, "2030-01-06", "2030-03-06"],
    [
      "terjadwal-mulai-besok-tanpa-akhir",
      "2030-06-16",
      null,
      null,
      "2030-01-07",
      "2030-03-07",
    ],
    [
      "kedaluwarsa",
      "2030-01-01",
      "2030-06-14",
      null,
      "2030-01-08",
      "2030-03-08",
    ],
    [
      "dicabut-baru",
      "2030-01-01",
      null,
      "2030-05-01",
      "2030-01-09",
      "2030-05-01",
    ],
    [
      "dicabut-lama",
      "2030-01-01",
      "2030-06-01",
      "2030-02-01",
      "2030-01-10",
      "2030-02-01",
    ],
    // Same creation and same last change: only the name tells them apart.
    ["seri-a", "2030-01-01", null, null, "2030-02-02", "2030-04-04"],
    ["seri-b", "2030-01-01", null, null, "2030-02-02", "2030-04-04"],
  ];
  for (const [who, from, until, revoked, created, changed] of clients) {
    const [row] = await db
      .insert(ic)
      .values({
        name: nameOf(who),
        tokenHash: `zz-${run}-${who}-${crypto.randomUUID()}`,
        tokenPrefix: "uvk_zz",
        scopes: ["employees:read"],
        createdBy: creatorId,
        validFrom: from,
        validUntil: until,
        revokedAt: revoked ? instant(revoked) : null,
        revokedBy: revoked ? revokerId : null,
        createdAt: instant(created),
        updatedAt: instant(changed),
      })
      .returning({ id: ic.id });
    id.set(who, row!.id);
    made.clients.push(row!.id);
  }
});

afterAll(async () => {
  if (made.clients.length)
    await db.delete(ic).where(inArray(ic.id, made.clients));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (roleIds.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, roleIds));
});

describe("Status filter", () => {
  const byStatus = {
    active: [
      "aktif-terbuka",
      "aktif-jauh",
      "aktif-sehari-lewat-jendela",
      "seri-a",
      "seri-b",
    ],
    ending: ["habis-hari-terakhir", "habis-hari-ini"],
    scheduled: ["terjadwal", "terjadwal-mulai-besok-tanpa-akhir"],
    expired: ["kedaluwarsa"],
    revoked: ["dicabut-baru", "dicabut-lama"],
  };

  for (const status of INTEGRATION_STATUSES)
    test(`in.${status} keeps exactly the clients in that status`, async () => {
      expect(
        (await seen({ filter: { status: `in.${status}` } })).sort()
      ).toEqual([...byStatus[status]].sort());
    });

  test("the five values partition the clients: every one is in exactly one", async () => {
    const all = await seen();
    const parts = await Promise.all(
      INTEGRATION_STATUSES.map((s) => seen({ filter: { status: `in.${s}` } }))
    );
    expect(parts.flat().sort()).toEqual([...all].sort());
    expect(new Set(parts.flat()).size).toBe(all.length);
  });

  test("the last day of the ending window is included, the day after is not", async () => {
    const ending = await seen({ filter: { status: "in.ending" } });
    expect(ending).toContain("habis-hari-terakhir"); // 2030-06-29, today + 14
    expect(ending).not.toContain("aktif-sehari-lewat-jendela"); // 2030-06-30
  });

  test("the site date the caller passes decides: a day later, today's last day has expired", async () => {
    const tomorrow = "2030-06-16";
    expect(
      await seen({ filter: { status: "in.expired" } }, tomorrow)
    ).toContain("habis-hari-ini");
    expect(
      await seen({ filter: { status: "in.scheduled" } }, tomorrow)
    ).toEqual([]);
  });

  test("notin leaves out every listed status", async () => {
    expect(
      (
        await seen({ filter: { status: "notin.revoked,expired,scheduled" } })
      ).sort()
    ).toEqual([...byStatus.active, ...byStatus.ending].sort());
  });

  test("listing all five with in changes nothing, with notin matches nothing", async () => {
    const every = INTEGRATION_STATUSES.join(",");
    expect(await seen({ filter: { status: `in.${every}` } })).toHaveLength(12);
    expect(await seen({ filter: { status: `notin.${every}` } })).toEqual([]);
  });

  test("the total counts the same set as the page", async () => {
    const page = await IntegrationClientRepository().findAll(
      {
        page: 1,
        perPage: 1,
        search: tag,
        filter: { status: "in.revoked" },
      },
      TODAY
    );
    expect(page.data).toHaveLength(1);
    expect(page.meta).toEqual({ page: 1, limit: 1, totalCount: 2 });
  });
});

describe("search", () => {
  test("matches the name, whatever its case", async () => {
    expect(await seen({ search: nameOf("KEDALUWARSA").toLowerCase() })).toEqual(
      ["kedaluwarsa"]
    );
  });

  test("a percent sign or an underscore means itself", async () => {
    expect(await seen({ search: `${tag} %` })).toEqual([]);
    expect(await seen({ search: `${tag} _erjadwal` })).toEqual([]);
  });

  test("does not match the token prefix or the creator's name", async () => {
    expect(await seen({ search: "uvk_zz" })).toEqual([]);
    expect(await seen({ search: `${tag} pembuat` })).toEqual([]);
  });
});

describe("order", () => {
  test("the default is recent: revoked last, then the latest change, the latest creation", async () => {
    expect(integrationClientDefaultSort).toEqual({
      sort: "recent",
      direction: "desc",
    });
    expect(await seen()).toEqual([
      "seri-a", // 2030-04-04, created 2030-02-02: name breaks the tie
      "seri-b",
      "kedaluwarsa", // 2030-03-08
      "terjadwal-mulai-besok-tanpa-akhir", // 2030-03-07
      "terjadwal", // 2030-03-06
      "aktif-jauh", // 2030-03-05
      "habis-hari-terakhir", // 2030-03-04
      "aktif-sehari-lewat-jendela", // 2030-03-03
      "habis-hari-ini", // 2030-03-02
      "aktif-terbuka", // 2030-03-01
      "dicabut-baru", // revoked, 2030-05-01
      "dicabut-lama", // revoked, 2030-02-01
    ]);
  });

  test("name sorts by name, in the direction asked, ties by id", async () => {
    const asc = await seen({ sort: "name", sortDirection: "asc" });
    expect(asc[0]).toBe("aktif-jauh");
    expect(asc.at(-1)).toBe("terjadwal-mulai-besok-tanpa-akhir");
    const desc = await seen({ sort: "name", sortDirection: "desc" });
    expect(desc).toEqual([...asc].reverse());
  });

  test("a sort the list does not have is refused with a 400", async () => {
    expect(integrationClientSortableFields.sort()).toEqual(["name", "recent"]);
    await expect(seen({ sort: "createdBy" })).rejects.toBeInstanceOf(
      BadRequestError
    );
  });
});

describe("paging", () => {
  test("a page holds perPage rows and the total is the whole set", async () => {
    const page = await IntegrationClientRepository().findAll(
      {
        page: 2,
        perPage: 4,
        search: tag,
        filter: {},
        sort: "name",
        sortDirection: "asc",
      },
      TODAY
    );
    expect(page.data).toHaveLength(4);
    expect(page.meta.totalCount).toBeGreaterThanOrEqual(12);
    expect(page.meta.page).toBe(2);
    expect(page.meta.limit).toBe(4);
  });

  test("a page past the end has no rows and the true total", async () => {
    const page = await IntegrationClientRepository().findAll(
      { page: 50, perPage: 10, search: tag, filter: {} },
      TODAY
    );
    expect(page.data).toEqual([]);
    expect(page.meta.totalCount).toBeGreaterThanOrEqual(12);
  });
});

describe("what a row carries", () => {
  test("names the creator and the revoker, ISO times, no token hash", async () => {
    const page = await IntegrationClientRepository().findAll(
      { page: 1, perPage: 100, search: nameOf("dicabut-baru"), filter: {} },
      TODAY
    );
    const [row] = page.data;
    expect(row).toMatchObject({
      id: id.get("dicabut-baru"),
      name: nameOf("dicabut-baru"),
      tokenPrefix: "uvk_zz",
      scopes: ["employees:read"],
      allowedIps: [],
      createdByName: `${tag} pembuat`,
      revokedByName: `${tag} pencabut`,
      createdAt: "2030-01-09T00:00:00.000Z",
      lastUsedAt: null,
      revokedAt: "2030-05-01T00:00:00.000Z",
      validFrom: "2030-01-01",
      validUntil: null,
    });
    expect(JSON.stringify(row)).not.toContain("zz-" + run);
    expect(Object.keys(row!)).not.toContain("tokenHash");
  });
});

describe("refusals", () => {
  test("a filter key the list does not have is a 400", async () => {
    expect(integrationClientFilterableFields.map((f) => f.field)).toEqual([
      "status",
    ]);
    await expect(
      seen({ filter: { name: "contains.x" } })
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  test("a status value that is not one is a 400", async () => {
    await expect(
      seen({ filter: { status: "in.aktif" } })
    ).rejects.toBeInstanceOf(BadRequestError);
  });

  test("a value the filter cannot read is a 400", async () => {
    await expect(seen({ filter: { status: "active" } })).rejects.toBeInstanceOf(
      BadRequestError
    );
    await expect(
      seen({ filter: { status: "contains.active" } })
    ).rejects.toBeInstanceOf(BadRequestError);
  });
});
