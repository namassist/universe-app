/**
 * Who may open which catalogue: a grant opens its own catalogue and no other,
 * on every `/master` route, and the menus that read a catalogue's options open
 * exactly the ones listed here.
 * Needs the test Postgres and Redis:
 *   bun test src/modules/master/test/index.access.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import {
  MASTER_KINDS,
  type AccessMode,
  type MasterKind,
  type MenuSlug,
} from "@universe/contracts";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { errorHandler } from "../../../plugins/error-handler";
import { MasterModule } from "../index";

const app = new Elysia().use(errorHandler).use(MasterModule);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Akses ${uid()}`;

const made = { users: [] as string[], roles: [] as string[] };

const FORBIDDEN = { code: "forbidden", message: "Akses ditolak" };

async function signIn(menuSlug: MenuSlug, mode: AccessMode): Promise<string> {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-akses-${uid()}`, name: tag, scope: "all" })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db
    .insert(schema.rolePermissions)
    .values({ roleId: role!.id, menuSlug, mode });
  const [user] = await db
    .insert(schema.users)
    .values({
      email: `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId: role!.id,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  const session = await createSession("user", user!.id, "cookie");
  return `${SESSION_COOKIE}=${session.id}`;
}

type Probe = {
  name: string;
  mode: AccessMode;
  /** What a caller let through gets, per catalogue. No probe writes a row. */
  opens: number | ((kind: string) => number);
  send: (kind: string, cookie?: string) => Promise<Response>;
};

const call = (
  method: string,
  path: string,
  cookie?: string,
  body?: object | FormData
): Promise<Response> => {
  const headers = new Headers(cookie ? { cookie } : {});
  if (body && !(body instanceof FormData))
    headers.set("content-type", "application/json");
  return app.handle(
    new Request(`http://localhost/master/${path}`, {
      method,
      headers,
      ...(body
        ? { body: body instanceof FormData ? body : JSON.stringify(body) }
        : {}),
    })
  );
};

/** A file that is not a workbook: accepted by the schema, refused by the import. */
function junkFile(): FormData {
  const form = new FormData();
  form.append("file", new File(["bukan xlsx"], "salah.xlsx"));
  return form;
}

const nobody = crypto.randomUUID();
const companyCode = `ZA${uid()}`;

/** The catalogues an entry of this run's name is made in, for the create probe. */
const HELD_NAME = [
  schema.unitTypes,
  schema.unitModels,
  schema.unitBrands,
  schema.unitClasses,
  schema.simperTypes,
  schema.simperCodes,
  schema.mess,
] as const;

const LIST: Probe = {
  name: "list",
  mode: "view",
  opens: 200,
  send: (kind, cookie) => call("GET", kind, cookie),
};

const OPTIONS: Probe = {
  name: "options",
  mode: "view",
  opens: 200,
  send: (kind, cookie) => call("GET", `${kind}/options`, cookie),
};

const PROBES: Probe[] = [
  LIST,
  OPTIONS,
  {
    name: "detail",
    mode: "view",
    opens: 404,
    send: (kind, cookie) => call("GET", `${kind}/${nobody}`, cookie),
  },
  {
    name: "export",
    mode: "view",
    opens: 200,
    // A search nothing matches, so the workbook stays small.
    send: (kind, cookie) =>
      call("GET", `${kind}/export?search=${nobody}`, cookie),
  },
  {
    name: "template",
    mode: "manage",
    opens: 200,
    send: (kind, cookie) => call("GET", `${kind}/import/template`, cookie),
  },
  {
    name: "create",
    mode: "manage",
    // A name (and a company code) this run already holds; departemen and
    // jabatan are refused first for naming no owner.
    opens: (kind) => (kind === "departemen" || kind === "jabatan" ? 400 : 422),
    send: (kind, cookie) =>
      call("POST", kind, cookie, { name: tag, code: companyCode }),
  },
  {
    name: "import preview",
    mode: "manage",
    opens: 400, // the file is no workbook
    send: (kind, cookie) =>
      call("POST", `${kind}/import/preview`, cookie, junkFile()),
  },
  {
    name: "import",
    mode: "manage",
    opens: 400,
    send: (kind, cookie) => call("POST", `${kind}/import`, cookie, junkFile()),
  },
  {
    name: "bulk delete",
    mode: "manage",
    opens: 200, // an id already gone counts as deleted
    send: (kind, cookie) =>
      call("POST", `${kind}/bulk-delete`, cookie, { ids: [nobody] }),
  },
  {
    name: "edit",
    mode: "manage",
    opens: 404,
    send: (kind, cookie) =>
      call("PATCH", `${kind}/${nobody}`, cookie, { name: "x" }),
  },
  {
    name: "delete",
    mode: "manage",
    opens: 404,
    send: (kind, cookie) => call("DELETE", `${kind}/${nobody}`, cookie),
  },
];

/** The menus beside a catalogue's own that may read its options. */
const OPTION_READERS: [MenuSlug, MasterKind[]][] = [
  ["fit-to-work", ["departemen", "jabatan", "mess"]],
  ["roster-correction", ["departemen"]],
  ["roster-data", ["departemen", "jabatan"]],
  ["attendance", ["departemen", "jabatan", "perusahaan"]],
  ["tiket", ["departemen"]],
  ["unit-status", ["jenis-unit", "kelas-unit"]],
];

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  for (const table of HELD_NAME) await db.insert(table).values({ name: tag });
  await db.insert(schema.companies).values({ name: tag, code: companyCode });
});

afterAll(async () => {
  for (const table of [...HELD_NAME, schema.companies])
    await db.delete(table).where(eq(table.name, tag));
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("a grant on one catalogue", () => {
  for (const held of MASTER_KINDS)
    for (const mode of ["view", "manage"] as const)
      test(`${mode} on ${held} opens ${held} and no other`, async () => {
        const cookie = await signIn(held, mode);
        for (const kind of MASTER_KINDS)
          for (const probe of PROBES) {
            const res = await probe.send(kind, cookie);
            const at = `${probe.name} ${kind}`;
            const opened =
              kind === held && (mode === "manage" || probe.mode === "view");
            if (opened) {
              const opens =
                typeof probe.opens === "number"
                  ? probe.opens
                  : probe.opens(kind);
              expect([at, res.status]).toEqual([at, opens]);
            } else {
              expect([at, res.status]).toEqual([at, 403]);
              expect(await res.json()).toEqual(FORBIDDEN);
            }
          }
      });
});

describe("the menus that read a catalogue's options", () => {
  for (const [menu, kinds] of OPTION_READERS)
    test(`${menu} opens the options of ${kinds.join(", ")} and nothing else`, async () => {
      // `manage`, the most the menu can hold, so nothing hides behind the mode.
      for (const mode of ["view", "manage"] as const) {
        const cookie = await signIn(menu, mode);
        for (const kind of MASTER_KINDS)
          for (const probe of PROBES) {
            const at = `${mode} ${probe.name} ${kind}`;
            const opened = probe === OPTIONS && kinds.includes(kind);
            const res = await probe.send(kind, cookie);
            expect([at, res.status]).toEqual([at, opened ? 200 : 403]);
          }
      }
    });

  test("a menu that reads no catalogue opens none", async () => {
    const cookie = await signIn("roles", "manage");
    for (const kind of MASTER_KINDS) {
      expect((await OPTIONS.send(kind, cookie)).status).toBe(403);
      expect((await LIST.send(kind, cookie)).status).toBe(403);
    }
  });
});

describe("before any grant is read", () => {
  test("no session is a 401 on every route of every catalogue", async () => {
    for (const kind of MASTER_KINDS)
      for (const probe of PROBES) {
        const at = `${probe.name} ${kind}`;
        expect([at, (await probe.send(kind)).status]).toEqual([at, 401]);
      }
  });

  test("an unknown catalogue is a 422 on every route", async () => {
    const cookie = await signIn("departemen", "manage");
    // `constructor` is a key every object answers to.
    for (const kind of ["bukan-katalog", "constructor", "fit-to-work"])
      for (const probe of PROBES) {
        const at = `${probe.name} ${kind}`;
        const { status } = await probe.send(kind, cookie);
        expect([at, status]).toEqual([at, 422]);
      }
  });
});
