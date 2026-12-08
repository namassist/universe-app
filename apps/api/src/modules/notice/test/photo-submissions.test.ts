/**
 * A profile photo an employee sends from the phone is not official until an
 * admin has checked it (D17 in apps/api/docs/design.md). Driven
 * through the real routes: the employee's side (`/me/photo`) and the admin's
 * (`/employees/photo-submissions`, `/employees/:nik/photo/submission/*`).
 * Needs the dev Postgres and Redis:
 *   bun --env-file=.env test src/modules/notice/test/photo-submissions.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { and, eq, inArray } from "drizzle-orm";

import { createSession, SESSION_COOKIE } from "../../auth/service";
import { db, schema } from "../../../db/index";
import { redis } from "../../../libs/redis";
import { deletePhoto, ensurePhotoDir, photoPath } from "../../../libs/storage";
import { employeesRoutes } from "../../roster/employees";
import { meRoutes } from "../../auth/me";
import { photoSubmissionRoutes } from "../photo-submissions";

const app = new Elysia()
  .use(employeesRoutes)
  .use(photoSubmissionRoutes)
  .use(meRoutes);

const uid = () => crypto.randomUUID().slice(0, 8);
const tag = `ZZ Uji Foto ${uid()}`;

const made = {
  users: [] as string[],
  roles: [] as string[],
  employees: [] as string[],
  positions: [] as string[],
  companies: [] as string[],
  departments: [] as string[],
};

type Person = { id: string; nik: string; cookie: string; userId: string };
let alice: Person; // department A
let bob: Person; //   department B
let adminA: Person; //  an employee of department A who also manages it
let dave: Person; //    department A, for the refusal that must not come back
let erin: Person; //    department A, deleted while a photo waits
let hank: Person; //    department A, whose refusal the history lists
let gina: Person; //    department A, whose waiting file goes missing
let deptAdmin: { cookie: string; userId: string }; // manages department A
let superAdmin: { cookie: string; userId: string };

/** A tiny but real PNG: the API stores bytes, it does not decode them. */
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const photo = (name = "foto.png", type = "image/png", bytes = PNG) => {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  return form;
};

const request = (
  method: string,
  path: string,
  cookie: string,
  body?: FormData | Record<string, unknown>
) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers:
        body && !(body instanceof FormData)
          ? { cookie, "content-type": "application/json" }
          : { cookie },
      body:
        body === undefined
          ? undefined
          : body instanceof FormData
            ? body
            : JSON.stringify(body),
    })
  );

const upload = (who: Person) =>
  request("POST", "/me/photo", who.cookie, photo());

const cookieOf = async (userId: string) =>
  `${SESSION_COOKIE}=${(await createSession("user", userId, "cookie")).id}`;

async function makeRole(scope: "all" | "dept" | "self", manage: boolean) {
  const [role] = await db
    .insert(schema.roles)
    .values({ slug: `zz-foto-${uid()}`, name: tag, scope })
    .returning({ id: schema.roles.id });
  made.roles.push(role!.id);
  await db.insert(schema.rolePermissions).values({
    roleId: role!.id,
    menuSlug: "employees",
    mode: manage ? "manage" : "view",
  });
  return role!.id;
}

async function makeUser(roleId: string, nik: string | null) {
  const [user] = await db
    .insert(schema.users)
    .values({
      nik,
      email: nik ? null : `zz-${uid()}@uji.local`,
      name: tag,
      passwordHash: "x",
      roleId,
      mustChangePassword: false,
    })
    .returning({ id: schema.users.id });
  made.users.push(user!.id);
  return { userId: user!.id, cookie: await cookieOf(user!.id) };
}

async function makePerson(
  companyId: string,
  departmentId: string,
  positionId: string,
  roleId: string,
  label: string
): Promise<Person> {
  const nik = `ZZ${label}${uid()}`;
  const [row] = await db
    .insert(schema.employees)
    .values({
      nik,
      name: `${tag} ${label}`,
      companyId,
      departmentId,
      positionId,
    })
    .returning({ id: schema.employees.id });
  made.employees.push(row!.id);
  return { id: row!.id, nik, ...(await makeUser(roleId, nik)) };
}

const pendingOf = async (employeeId: string) =>
  db
    .select()
    .from(schema.employeePhotoSubmissions)
    .where(
      and(
        eq(schema.employeePhotoSubmissions.employeeId, employeeId),
        eq(schema.employeePhotoSubmissions.status, "pending")
      )
    );

const pendingOfEmployee = (employeeId: string) => pendingOf(employeeId);

const officialOf = async (employeeId: string) =>
  (
    await db
      .select({ file: schema.employees.photoFileName })
      .from(schema.employees)
      .where(eq(schema.employees.id, employeeId))
  )[0]?.file ?? null;

const onDisk = (fileName: string) => Bun.file(photoPath(fileName)).exists();

const noticesOf = (
  employeeId: string,
  kind: "photo-approved" | "photo-rejected"
) =>
  db
    .select()
    .from(schema.personNotifications)
    .where(
      and(
        eq(schema.personNotifications.employeeId, employeeId),
        eq(schema.personNotifications.kind, kind)
      )
    );

/** Gives a person an official photo straight in the database, as an old one. */
async function giveOfficialPhoto(who: Person) {
  const fileName = `zz-${uid()}.png`;
  await ensurePhotoDir();
  await Bun.write(photoPath(fileName), PNG);
  await db
    .update(schema.employees)
    .set({ photoFileName: fileName })
    .where(eq(schema.employees.id, who.id));
  return fileName;
}

beforeAll(async () => {
  // modules/muster/test/scheduler.test.ts disconnects the shared client in its teardown, and bun
  // runs every file in one process.
  if (redis.status === "end") await redis.connect();

  const [company] = await db
    .insert(schema.companies)
    .values({ name: tag, code: `ZZ${uid()}` })
    .returning({ id: schema.companies.id });
  made.companies.push(company!.id);
  const [a] = await db
    .insert(schema.departments)
    .values({ name: `${tag} A`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  const [b] = await db
    .insert(schema.departments)
    .values({ name: `${tag} B`, companyId: company!.id })
    .returning({ id: schema.departments.id });
  made.departments.push(a!.id, b!.id);
  const [pa] = await db
    .insert(schema.positions)
    .values({ name: `${tag} PA`, departmentId: a!.id })
    .returning({ id: schema.positions.id });
  const [pb] = await db
    .insert(schema.positions)
    .values({ name: `${tag} PB`, departmentId: b!.id })
    .returning({ id: schema.positions.id });
  made.positions.push(pa!.id, pb!.id);

  const selfRole = await makeRole("self", false);
  alice = await makePerson(company!.id, a!.id, pa!.id, selfRole, "alice");
  bob = await makePerson(company!.id, b!.id, pb!.id, selfRole, "bob");

  // A department admin is an employee of department A with a dept-scoped role.
  dave = await makePerson(company!.id, a!.id, pa!.id, selfRole, "dave");
  erin = await makePerson(company!.id, a!.id, pa!.id, selfRole, "erin");
  hank = await makePerson(company!.id, a!.id, pa!.id, selfRole, "hank");
  gina = await makePerson(company!.id, a!.id, pa!.id, selfRole, "gina");
  adminA = await makePerson(
    company!.id,
    a!.id,
    pa!.id,
    await makeRole("dept", true),
    "admina"
  );
  deptAdmin = { cookie: adminA.cookie, userId: adminA.userId };
  superAdmin = await makeUser(await makeRole("all", true), null);
});

afterAll(async () => {
  // Files first: the rows that name them go with the employees.
  const files = [
    ...(
      await db
        .select({ f: schema.employeePhotoSubmissions.fileName })
        .from(schema.employeePhotoSubmissions)
        .where(
          inArray(schema.employeePhotoSubmissions.employeeId, made.employees)
        )
    ).map((r) => r.f),
    ...(
      await db
        .select({ f: schema.employees.photoFileName })
        .from(schema.employees)
        .where(inArray(schema.employees.id, made.employees))
    ).flatMap((r) => (r.f ? [r.f] : [])),
  ];
  for (const f of files) await deletePhoto(f);
  if (made.users.length)
    await db.delete(schema.users).where(inArray(schema.users.id, made.users));
  if (made.roles.length)
    await db.delete(schema.roles).where(inArray(schema.roles.id, made.roles));
  if (made.employees.length)
    await db
      .delete(schema.employees)
      .where(inArray(schema.employees.id, made.employees));
  if (made.positions.length)
    await db
      .delete(schema.positions)
      .where(inArray(schema.positions.id, made.positions));
  if (made.departments.length)
    await db
      .delete(schema.departments)
      .where(inArray(schema.departments.id, made.departments));
  if (made.companies.length)
    await db
      .delete(schema.companies)
      .where(inArray(schema.companies.id, made.companies));
});

describe("an employee sends their own photo", () => {
  test("is stored as pending and leaves the official photo alone", async () => {
    const official = await giveOfficialPhoto(alice);

    const res = await upload(alice);

    expect(res.status).toBe(200);
    const rows = await pendingOf(alice.id);
    expect(rows).toHaveLength(1);
    expect(await onDisk(rows[0]!.fileName)).toBe(true);
    expect(await officialOf(alice.id)).toBe(official);
  });

  test("shows as pending on the profile", async () => {
    const res = await request("GET", "/me/profile", alice.cookie);

    const body = (await res.json()) as {
      photoSubmission: { status: string; rejectReason: string | null } | null;
    };
    expect(body.photoSubmission?.status).toBe("pending");
    expect(body.photoSubmission?.rejectReason).toBeNull();
  });

  test("a second upload replaces the pending one and removes its file", async () => {
    const [first] = await pendingOf(alice.id);

    const res = await upload(alice);

    expect(res.status).toBe(200);
    const rows = await pendingOf(alice.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.fileName).not.toBe(first!.fileName);
    expect(await onDisk(first!.fileName)).toBe(false);
    expect(await onDisk(rows[0]!.fileName)).toBe(true);
  });

  test("serves the sender their own pending file", async () => {
    const res = await request("GET", "/me/photo/submission", alice.cookie);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });

  test("another employee never sees it", async () => {
    const res = await request("GET", "/me/photo/submission", bob.cookie);

    expect(res.status).toBe(404);
  });

  test("a pending photo is not served as the official one", async () => {
    // Bob has never had a photo; only a pending one.
    await upload(bob);

    const me = await request("GET", "/me/photo", bob.cookie);
    const register = await request(
      "GET",
      `/employees/${bob.nik}/photo`,
      superAdmin.cookie
    );

    expect(me.status).toBe(404);
    expect(register.status).toBe(404);
    expect(await officialOf(bob.id)).toBeNull();
  });

  test("refuses a file that is not an image and stores nothing", async () => {
    const before = await db.select().from(schema.employeePhotoSubmissions);

    const res = await request(
      "POST",
      "/me/photo",
      alice.cookie,
      photo("catatan.txt", "text/plain")
    );

    expect(res.status).toBe(422);
    const after = await db.select().from(schema.employeePhotoSubmissions);
    expect(after).toHaveLength(before.length);
  });

  test("refuses a photo over the size limit", async () => {
    const res = await request(
      "POST",
      "/me/photo",
      alice.cookie,
      photo("besar.png", "image/png", new Uint8Array(5 * 1024 * 1024 + 1))
    );

    expect(res.status).toBe(422);
  });

  test("needs a signed-in person", async () => {
    const res = await request("POST", "/me/photo", "", photo());

    expect(res.status).toBe(401);
  });
});

describe("the admin's queue", () => {
  test("a department admin sees only their department's submissions", async () => {
    const res = await request(
      "GET",
      "/employees/photo-submissions",
      deptAdmin.cookie
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { nik: string }[];
      total: number;
    };
    const niks = body.items.map((i) => i.nik);
    expect(niks).toContain(alice.nik);
    expect(niks).not.toContain(bob.nik);
  });

  test("an all-scope admin sees every department", async () => {
    const res = await request(
      "GET",
      "/employees/photo-submissions",
      superAdmin.cookie
    );

    const niks = ((await res.json()) as { items: { nik: string }[] }).items.map(
      (i) => i.nik
    );
    expect(niks).toContain(alice.nik);
    expect(niks).toContain(bob.nik);
  });

  test("an employee without the Employees manage grant is refused", async () => {
    const list = await request(
      "GET",
      "/employees/photo-submissions",
      alice.cookie
    );
    const approve = await request(
      "POST",
      `/employees/${alice.nik}/photo/submission/approve`,
      alice.cookie
    );

    expect(list.status).toBe(403);
    expect(approve.status).toBe(403);
    expect(await pendingOf(alice.id)).toHaveLength(1);
  });

  test("a department admin cannot reach another department's submission", async () => {
    const file = await request(
      "GET",
      `/employees/${bob.nik}/photo/submission`,
      deptAdmin.cookie
    );
    const approve = await request(
      "POST",
      `/employees/${bob.nik}/photo/submission/approve`,
      deptAdmin.cookie
    );
    const reject = await request(
      "POST",
      `/employees/${bob.nik}/photo/submission/reject`,
      deptAdmin.cookie,
      { reason: "Tidak memakai seragam" }
    );

    expect(file.status).toBe(404);
    expect(approve.status).toBe(404);
    expect(reject.status).toBe(404);
    expect(await pendingOf(bob.id)).toHaveLength(1);
  });

  test("the admin can look at the pending file", async () => {
    const res = await request(
      "GET",
      `/employees/${alice.nik}/photo/submission`,
      deptAdmin.cookie
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });
});

describe("approving", () => {
  test("makes the submission the official photo and removes the old file", async () => {
    const oldOfficial = await officialOf(alice.id);
    const [pending] = await pendingOf(alice.id);

    const res = await request(
      "POST",
      `/employees/${alice.nik}/photo/submission/approve`,
      deptAdmin.cookie
    );

    expect(res.status).toBe(200);
    expect(await officialOf(alice.id)).toBe(pending!.fileName);
    expect(await onDisk(pending!.fileName)).toBe(true);
    expect(await onDisk(oldOfficial!)).toBe(false);
    const [row] = await db
      .select()
      .from(schema.employeePhotoSubmissions)
      .where(eq(schema.employeePhotoSubmissions.id, pending!.id));
    expect(row!.status).toBe("approved");
    expect(row!.reviewedBy).toBe(deptAdmin.userId);
    expect(row!.reviewedAt).not.toBeNull();
  });

  test("tells the employee, and the photo now serves on /me/photo", async () => {
    expect(await noticesOf(alice.id, "photo-approved")).toHaveLength(1);
    const res = await request("GET", "/me/photo", alice.cookie);
    expect(res.status).toBe(200);
  });

  test("clears the pending state on the profile", async () => {
    const res = await request("GET", "/me/profile", alice.cookie);

    const body = (await res.json()) as { photoSubmission: unknown };
    expect(body.photoSubmission).toBeNull();
  });

  test("moves the employee to the top of the register", async () => {
    // Read through the list order only: the register shows the most recently
    // edited first, and `adminA` (created last) starts there.
    const firstName = async () => {
      const res = await request(
        "GET",
        `/employees?q=${encodeURIComponent(tag)}`,
        deptAdmin.cookie
      );
      return ((await res.json()) as { rows: { nik: string }[] }).rows[0]?.nik;
    };
    expect(await firstName()).not.toBe(dave.nik);

    expect((await upload(dave)).status).toBe(200);
    expect(await firstName()).not.toBe(dave.nik);
    const res = await request(
      "POST",
      `/employees/${dave.nik}/photo/submission/approve`,
      deptAdmin.cookie
    );
    expect(res.status).toBe(200);

    expect(await firstName()).toBe(dave.nik);
  });

  test("with nothing pending there is nothing to approve", async () => {
    const res = await request(
      "POST",
      `/employees/${alice.nik}/photo/submission/approve`,
      deptAdmin.cookie
    );

    expect(res.status).toBe(404);
  });
});

describe("rejecting", () => {
  test("needs a reason", async () => {
    const res = await request(
      "POST",
      `/employees/${bob.nik}/photo/submission/reject`,
      superAdmin.cookie,
      { reason: "   " }
    );

    expect(res.status).toBe(422);
    expect(await pendingOf(bob.id)).toHaveLength(1);
  });

  test("removes the file, keeps the official photo and tells the employee why", async () => {
    const [pending] = await pendingOf(bob.id);

    const res = await request(
      "POST",
      `/employees/${bob.nik}/photo/submission/reject`,
      superAdmin.cookie,
      { reason: "Belum memakai seragam" }
    );

    expect(res.status).toBe(200);
    expect(await onDisk(pending!.fileName)).toBe(false);
    expect(await officialOf(bob.id)).toBeNull();
    const [row] = await db
      .select()
      .from(schema.employeePhotoSubmissions)
      .where(eq(schema.employeePhotoSubmissions.id, pending!.id));
    expect(row!.status).toBe("rejected");
    expect(row!.rejectReason).toBe("Belum memakai seragam");
    const [notice] = await noticesOf(bob.id, "photo-rejected");
    expect(notice!.params).toEqual({ reason: "Belum memakai seragam" });
  });

  test("shows the reason on the profile until a new photo is sent", async () => {
    const res = await request("GET", "/me/profile", bob.cookie);

    const body = (await res.json()) as {
      photoSubmission: { status: string; rejectReason: string } | null;
    };
    expect(body.photoSubmission?.status).toBe("rejected");
    expect(body.photoSubmission?.rejectReason).toBe("Belum memakai seragam");
  });

  test("a new upload after a rejection goes back to pending", async () => {
    const res = await upload(bob);

    expect(res.status).toBe(200);
    expect(await pendingOf(bob.id)).toHaveLength(1);
    const profile = await request("GET", "/me/profile", bob.cookie);
    const body = (await profile.json()) as {
      photoSubmission: { status: string };
    };
    expect(body.photoSubmission.status).toBe("pending");
  });
});

describe("an admin's own upload", () => {
  test("is official at once and withdraws the pending submission", async () => {
    const [pending] = await pendingOf(bob.id);

    const res = await request(
      "POST",
      `/employees/${bob.nik}/photo`,
      superAdmin.cookie,
      photo()
    );

    expect(res.status).toBe(200);
    expect(await pendingOf(bob.id)).toHaveLength(0);
    expect(await onDisk(pending!.fileName)).toBe(false);
    expect(await officialOf(bob.id)).not.toBeNull();
  });
});

describe("an admin's own photo", () => {
  test("shows in their own queue like anybody's", async () => {
    await upload(adminA);

    const res = await request(
      "GET",
      "/employees/photo-submissions",
      deptAdmin.cookie
    );

    const niks = ((await res.json()) as { items: { nik: string }[] }).items.map(
      (i) => i.nik
    );
    expect(niks).toContain(adminA.nik);
  });

  test("can be approved by the admin who sent it, and the record says so", async () => {
    const [pending] = await pendingOfEmployee(adminA.id);

    const res = await request(
      "POST",
      `/employees/${adminA.nik}/photo/submission/approve`,
      deptAdmin.cookie
    );

    expect(res.status).toBe(200);
    expect(await officialOf(adminA.id)).toBe(pending!.fileName);
    const [row] = await db
      .select()
      .from(schema.employeePhotoSubmissions)
      .where(eq(schema.employeePhotoSubmissions.id, pending!.id));
    // Self-approval is allowed (owner, 2026-12-07), but never anonymous.
    expect(row!.reviewedBy).toBe(deptAdmin.userId);
  });

  test("an employee without the Employees manage grant still cannot decide their own", async () => {
    // Alice has no manage grant: the gate is the permission, not the NIK.
    await upload(alice);

    const res = await request(
      "POST",
      `/employees/${alice.nik}/photo/submission/approve`,
      alice.cookie
    );

    expect(res.status).toBe(403);
    expect(await pendingOfEmployee(alice.id)).toHaveLength(1);
  });
});

describe("what the file must be", () => {
  test("refuses bytes that are not an image even under an image name", async () => {
    const before = await db.select().from(schema.employeePhotoSubmissions);

    const res = await request(
      "POST",
      "/me/photo",
      dave.cookie,
      photo("seram.png", "image/png", new TextEncoder().encode("<html></html>"))
    );

    expect(res.status).toBe(422);
    const after = await db.select().from(schema.employeePhotoSubmissions);
    expect(after).toHaveLength(before.length);
  });
});

describe("a refusal that was answered by an admin's own upload", () => {
  test("does not come back on the profile", async () => {
    await upload(dave);
    await request(
      "POST",
      `/employees/${dave.nik}/photo/submission/reject`,
      superAdmin.cookie,
      { reason: "Belum memakai seragam" }
    );
    const refused = await request("GET", "/me/profile", dave.cookie);
    expect(
      ((await refused.json()) as { photoSubmission: unknown }).photoSubmission
    ).not.toBeNull();

    await request(
      "POST",
      `/employees/${dave.nik}/photo`,
      superAdmin.cookie,
      photo()
    );

    const res = await request("GET", "/me/profile", dave.cookie);
    expect(
      ((await res.json()) as { photoSubmission: unknown }).photoSubmission
    ).toBeNull();
  });
});

describe("the history", () => {
  test("lists refused photos, newest first", async () => {
    await upload(hank);
    await request(
      "POST",
      `/employees/${hank.nik}/photo/submission/reject`,
      superAdmin.cookie,
      { reason: "Foto buram" }
    );

    const res = await request(
      "GET",
      "/employees/photo-submissions?status=rejected",
      superAdmin.cookie
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: { nik: string; status: string; submittedAt: string }[];
    };
    expect(body.items.map((i) => i.nik)).toContain(hank.nik);
    expect(body.items.every((i) => i.status === "rejected")).toBe(true);
    const times = body.items.map((i) => Date.parse(i.submittedAt));
    expect(times).toEqual([...times].sort((x, y) => y - x));
  });
});

describe("limits and failures", () => {
  test("a reason longer than the limit is refused", async () => {
    await upload(erin);

    const res = await request(
      "POST",
      `/employees/${erin.nik}/photo/submission/reject`,
      superAdmin.cookie,
      { reason: "x".repeat(301) }
    );

    expect(res.status).toBe(422);
    expect(await pendingOfEmployee(erin.id)).toHaveLength(1);
  });

  test("deleting the employee removes the file that was waiting", async () => {
    const [pending] = await pendingOfEmployee(erin.id);
    // An account carrying the NIK would refuse the delete (409, design D10).
    await db.delete(schema.users).where(eq(schema.users.id, erin.userId));

    const res = await request(
      "DELETE",
      `/employees/${erin.nik}`,
      superAdmin.cookie
    );

    expect(res.status).toBe(200);
    expect(await onDisk(pending!.fileName)).toBe(false);
  });

  test("a waiting file that has gone missing cannot be approved", async () => {
    await upload(gina);
    const [pending] = await pendingOfEmployee(gina.id);
    await deletePhoto(pending!.fileName);

    const res = await request(
      "POST",
      `/employees/${gina.nik}/photo/submission/approve`,
      superAdmin.cookie
    );

    expect(res.status).toBe(409);
    expect(await officialOf(gina.id)).toBeNull();
  });
});
