/**
 * Releases of the sideloaded app, managed from Setting → Versi Android, and
 * the two things a phone asks without a session: is this build still
 * supported, and where is the new one (docs/prd.md, Mobile app → Client stack
 * and distribution).
 *
 * What must hold: a release is described by its own APK, never by hand; each
 * one is newer than every one before it and the same app; the newest active
 * release is offered and the newest active mandatory one is the minimum; a
 * withdrawn release is neither offered nor served; deleting frees the file
 * but keeps the row, so a build number is never used twice; only Setting's
 * holders manage any of it.
 *
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/mobile/test/index.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { and, eq, inArray, max } from "drizzle-orm";
import type { AccessMode, MenuSlug } from "@universe/contracts";

import { buildApk } from "./apk-fixture";
import { createSession, SESSION_COOKIE } from "../../../auth/session";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { apkPath, deleteApk } from "../../../libs/storage";
import { mobileRoutes } from "../index";

const app = new Elysia().use(mobileRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Rilis ${uid()}`;
const made = { users: [] as string[], roles: [] as string[] };

type Release = {
  id: string;
  platform: "android";
  versionCode: number;
  versionName: string;
  packageName: string;
  sizeBytes: number;
  sha256: string;
  mandatory: boolean;
  notes: string | null;
  active: boolean;
  /** False once the APK was deleted to free the disk; the row stays. */
  hasFile: boolean;
  createdByName: string | null;
  createdAt: string;
};

type Version = {
  platform: string;
  minimumBuild: number | null;
  latestBuild: number | null;
  minimumVersionName: string | null;
  latestVersionName: string | null;
  downloadUrl: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  notes: string | null;
};

async function makeUser(grants: { menu: MenuSlug; mode: AccessMode }[]) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-rilis-${uid()}`, name: tag, scope: "all" })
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
  return `${SESSION_COOKIE}=${session.id}`;
}

const send = (
  method: string,
  path: string,
  init: {
    cookie?: string;
    json?: unknown;
    form?: FormData;
    range?: string;
  } = {}
) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...(init.json ? { "content-type": "application/json" } : {}),
        ...(init.range ? { range: init.range } : {}),
      },
      ...(init.json ? { body: JSON.stringify(init.json) } : {}),
      ...(init.form ? { body: init.form } : {}),
    })
  );

let manager = "";
let viewer = "";
let outsider = "";
/** Above every release already in the database, so this file's are newest. */
let base = 0;
let packageName = "";

const apk = (versionCode: number, versionName = `9.${versionCode}`) =>
  buildApk({ packageName, versionCode, versionName });

function upload(
  cookie: string,
  bytes: Uint8Array,
  fields: { mandatory?: string; notes?: string } = {}
) {
  const form = new FormData();
  form.append("file", new File([bytes], "universe-release.apk"));
  if (fields.mandatory !== undefined)
    form.append("mandatory", fields.mandatory);
  if (fields.notes !== undefined) form.append("notes", fields.notes);
  return send("POST", "/mobile/releases", { cookie, form });
}

const version = async () =>
  (await (
    await send("GET", "/mobile/version?platform=android")
  ).json()) as Version;

beforeAll(async () => {
  if (redis.status === "end") await redis.connect();
  manager = await makeUser([{ menu: "setting", mode: "manage" }]);
  viewer = await makeUser([{ menu: "setting", mode: "view" }]);
  outsider = await makeUser([{ menu: "sound", mode: "manage" }]);

  const [top] = await db
    .select({ code: max(schema.mobileReleases.versionCode) })
    .from(schema.mobileReleases)
    .where(eq(schema.mobileReleases.platform, "android"));
  base = (top?.code ?? 0) + 1000;
  // Every release must be the same app as the ones before it.
  const [first] = await db
    .select({ packageName: schema.mobileReleases.packageName })
    .from(schema.mobileReleases)
    .where(eq(schema.mobileReleases.platform, "android"))
    .limit(1);
  packageName = first?.packageName ?? "id.co.unggul.universe";
});

afterAll(async () => {
  const mine = await db
    .select({
      id: schema.mobileReleases.id,
      fileName: schema.mobileReleases.fileName,
    })
    .from(schema.mobileReleases)
    .where(
      and(
        eq(schema.mobileReleases.platform, "android"),
        inArray(
          schema.mobileReleases.createdBy,
          made.users.length
            ? made.users
            : ["00000000-0000-0000-0000-000000000000"]
        )
      )
    );
  for (const r of mine) if (r.fileName) await deleteApk(r.fileName);
  if (mine.length)
    await db.delete(schema.mobileReleases).where(
      inArray(
        schema.mobileReleases.id,
        mine.map((r) => r.id)
      )
    );
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
});

describe("who manages releases", () => {
  test("someone without Setting is refused", async () => {
    expect(
      (await send("GET", "/mobile/releases", { cookie: outsider })).status
    ).toBe(403);
    expect((await upload(outsider, apk(base + 1))).status).toBe(403);
  });

  test("Setting's viewers may list but not upload", async () => {
    expect(
      (await send("GET", "/mobile/releases", { cookie: viewer })).status
    ).toBe(200);
    expect((await upload(viewer, apk(base + 1))).status).toBe(403);
  });

  test("no session, no list", async () => {
    expect((await send("GET", "/mobile/releases")).status).toBe(401);
  });
});

describe("uploading a release", () => {
  let first: Release;

  test("describes the release from the APK itself", async () => {
    const bytes = apk(base + 1, "9.1");
    const res = await upload(manager, bytes, { notes: "  Rilis uji  " });
    expect(res.status).toBe(201);
    first = (await res.json()) as Release;
    expect(first).toMatchObject({
      platform: "android",
      versionCode: base + 1,
      versionName: "9.1",
      packageName,
      sizeBytes: bytes.length,
      mandatory: false,
      notes: "Rilis uji",
      active: true,
      createdByName: `${tag} admin`,
    });
    const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    expect(first.sha256).toBe(digest);
  });

  test("refuses a file that is not an APK, and keeps nothing", async () => {
    const res = await upload(manager, new TextEncoder().encode("bukan apk"));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe("invalid_apk");
  });

  test("refuses a build that is not newer than every release", async () => {
    const res = await upload(manager, apk(base + 1));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe(
      "version_not_newer"
    );
  });

  test("refuses a different app", async () => {
    const other = buildApk({
      packageName: `${packageName}.lain`,
      versionCode: base + 50,
      versionName: "9.50",
    });
    const res = await upload(manager, other);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe(
      "package_mismatch"
    );
  });

  test("lists the newest first, with who uploaded it", async () => {
    await upload(manager, apk(base + 2));
    const list = (await (
      await send("GET", "/mobile/releases", { cookie: viewer })
    ).json()) as Release[];
    expect(list[0]!.versionCode).toBe(base + 2);
    expect(list[1]!.versionCode).toBe(base + 1);
    expect(list[1]!.id).toBe(first.id);
  });
});

describe("what a phone is told", () => {
  test("the newest active release is offered, with its download", async () => {
    const v = await version();
    expect(v.latestBuild).toBe(base + 2);
    expect(v.latestVersionName).toBe(`9.${base + 2}`);
    expect(v.downloadUrl).toMatch(
      /^\/v1\/mobile\/releases\/[0-9a-f-]{36}\/apk$/
    );
    expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(v.sizeBytes).toBeGreaterThan(0);
  });

  test("the newest active mandatory release is the minimum", async () => {
    const res = await upload(manager, apk(base + 3), {
      mandatory: "true",
      notes: "Wajib",
    });
    expect(res.status).toBe(201);
    await upload(manager, apk(base + 4));
    const v = await version();
    expect(v.minimumBuild).toBe(base + 3);
    expect(v.minimumVersionName).toBe(`9.${base + 3}`);
    expect(v.latestBuild).toBe(base + 4);
  });

  test("iOS has no releases yet, so nothing is required", async () => {
    const res = await send("GET", "/mobile/version?platform=ios");
    expect(await res.json()).toEqual({
      platform: "ios",
      minimumBuild: null,
      latestBuild: null,
      minimumVersionName: null,
      latestVersionName: null,
      downloadUrl: null,
      sha256: null,
      sizeBytes: null,
      notes: null,
    });
  });
});

describe("downloading", () => {
  test("serves the APK with no session, resumable", async () => {
    const v = await version();
    const whole = await send("GET", v.downloadUrl!.replace(/^\/v1/, ""));
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe(
      "application/vnd.android.package-archive"
    );
    expect(whole.headers.get("content-disposition")).toContain(".apk");
    const bytes = new Uint8Array(await whole.arrayBuffer());
    expect(new Bun.CryptoHasher("sha256").update(bytes).digest("hex")).toBe(
      v.sha256!
    );

    // Range is answered by Bun's server around the app, not by `handle`, so
    // the resume is checked over a real socket.
    const server = new Elysia().use(mobileRoutes).listen(0);
    try {
      const part = await fetch(
        `http://localhost:${server.server!.port}${v.downloadUrl!.replace(/^\/v1/, "")}`,
        { headers: { range: "bytes=10-19" } }
      );
      expect(part.status).toBe(206);
      expect((await part.arrayBuffer()).byteLength).toBe(10);
    } finally {
      await server.stop();
    }
  });

  test("an unknown release is 404", async () => {
    const res = await send(
      "GET",
      `/mobile/releases/${crypto.randomUUID()}/apk`
    );
    expect(res.status).toBe(404);
  });
});

describe("withdrawing and editing", () => {
  const byCode = async (code: number) =>
    (
      (await (
        await send("GET", "/mobile/releases", { cookie: manager })
      ).json()) as Release[]
    ).find((r) => r.versionCode === code)!;

  test("a withdrawn release is not offered; the one before it is", async () => {
    const newest = await byCode(base + 4);
    const res = await send("PATCH", `/mobile/releases/${newest.id}`, {
      cookie: manager,
      json: { active: false },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Release).active).toBe(false);
    expect((await version()).latestBuild).toBe(base + 3);

    const apkRes = await send("GET", `/mobile/releases/${newest.id}/apk`);
    expect(apkRes.status).toBe(404);
  });

  test("withdrawing the mandatory one lowers the minimum with it", async () => {
    const mandatory = await byCode(base + 3);
    await send("PATCH", `/mobile/releases/${mandatory.id}`, {
      cookie: manager,
      json: { active: false },
    });
    const v = await version();
    expect(v.latestBuild).toBe(base + 2);
    expect(v.minimumBuild === null || v.minimumBuild < base).toBe(true);
  });

  test("restoring and marking mandatory is an edit, not a re-upload", async () => {
    const mandatory = await byCode(base + 3);
    const res = await send("PATCH", `/mobile/releases/${mandatory.id}`, {
      cookie: manager,
      json: { active: true, notes: "  ", mandatory: true },
    });
    const body = (await res.json()) as Release;
    expect(body).toMatchObject({ active: true, mandatory: true, notes: null });
    expect((await version()).minimumBuild).toBe(base + 3);
  });

  test("an empty edit changes nothing and is not an error", async () => {
    const r = await byCode(base + 2);
    const res = await send("PATCH", `/mobile/releases/${r.id}`, {
      cookie: manager,
      json: {},
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Release).versionCode).toBe(base + 2);
  });

  test("the database refuses an active release with no file", async () => {
    const r = await byCode(base + 2);
    await expect(
      db
        .update(schema.mobileReleases)
        .set({ fileName: null })
        .where(eq(schema.mobileReleases.id, r.id))
        .execute()
    ).rejects.toThrow();
  });

  test("a viewer may not edit", async () => {
    const r = await byCode(base + 2);
    const res = await send("PATCH", `/mobile/releases/${r.id}`, {
      cookie: viewer,
      json: { mandatory: true },
    });
    expect(res.status).toBe(403);
  });
});

describe("deleting a release's file", () => {
  const list = async () =>
    (await (
      await send("GET", "/mobile/releases", { cookie: manager })
    ).json()) as Release[];

  test("an active release's file cannot be deleted", async () => {
    const active = (await list()).find((r) => r.active)!;
    const res = await send("DELETE", `/mobile/releases/${active.id}/apk`, {
      cookie: manager,
    });
    expect(res.status).toBe(409);
  });

  test("a withdrawn release loses its file and keeps its row", async () => {
    const withdrawn = (await list()).find(
      (r) => !r.active && r.versionCode > base
    )!;
    const [row] = await db
      .select({ fileName: schema.mobileReleases.fileName })
      .from(schema.mobileReleases)
      .where(eq(schema.mobileReleases.id, withdrawn.id));

    const res = await send("DELETE", `/mobile/releases/${withdrawn.id}/apk`, {
      cookie: manager,
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Release).hasFile).toBe(false);
    expect(await Bun.file(apkPath(row!.fileName!)).exists()).toBe(false);
    expect((await list()).some((r) => r.id === withdrawn.id)).toBe(true);
  });

  test("a release with no file cannot be restored", async () => {
    const gone = (await list()).find((r) => !r.hasFile)!;
    const res = await send("PATCH", `/mobile/releases/${gone.id}`, {
      cookie: manager,
      json: { active: true },
    });
    expect(res.status).toBe(409);
  });

  test("its build number still cannot be reused", async () => {
    const res = await upload(manager, apk(base + 4));
    expect(res.status).toBe(422);
  });
});
