/**
 * Writing a person's notices and pushing them, the one way every new kind
 * does it (docs/prd.md, Mobile app → Notifications on the phone).
 *
 *   bun --env-file=.env test src/modules/notice/test/announce.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

import { db, schema } from "../../../db/index";
import type { PushSender } from "../person-notify";
import { announce, type Notice } from "../announce";
import { makePeople, noticesOf, type People } from "./fixtures";

const WITH_ACCOUNT = "99200001";
const NO_ACCOUNT = "99200002";
const SWITCHED_OFF = "99200003";

let people: People;

beforeAll(async () => {
  people = await makePeople("Announce", [
    { nik: WITH_ACCOUNT, role: "user" },
    { nik: NO_ACCOUNT, role: null },
    { nik: SWITCHED_OFF, role: "user" },
  ]);
  await db
    .update(schema.users)
    .set({ active: false })
    .where(eq(schema.users.id, people.users.get(SWITCHED_OFF)!));
});

afterAll(async () => {
  await people.cleanup();
});

const NOW = new Date("1998-06-01T19:00:00");

const finger = (nik: string, key: string): Notice => ({
  employeeId: people.id(nik),
  kind: "finger-open",
  date: "1998-06-01",
  shift: "day",
  params: {},
  dedupeKey: key,
  availableAt: NOW,
});

function recordingSender() {
  const tokens: string[] = [];
  const sender: PushSender = {
    async send(token) {
      tokens.push(token);
      return "sent";
    },
  };
  return { sender, tokens };
}

describe("announce", () => {
  test("writes each notice once, however often it is announced", async () => {
    const key = `uji-announce-${crypto.randomUUID()}`;
    const first = await announce([finger(WITH_ACCOUNT, key)], {
      now: NOW,
      sender: null,
    });
    const again = await announce([finger(WITH_ACCOUNT, key)], {
      now: NOW,
      sender: null,
    });
    expect(first.written).toBe(1);
    expect(again.written).toBe(0);
    expect(await noticesOf(people.id(WITH_ACCOUNT))).toHaveLength(1);
  });

  test("writes nothing for somebody with no account, or a switched-off one", async () => {
    const result = await announce(
      [
        finger(NO_ACCOUNT, `uji-none-${crypto.randomUUID()}`),
        finger(SWITCHED_OFF, `uji-off-${crypto.randomUUID()}`),
      ],
      { now: NOW, sender: null }
    );
    expect(result.written).toBe(0);
    expect(await noticesOf(people.id(NO_ACCOUNT))).toHaveLength(0);
    expect(await noticesOf(people.id(SWITCHED_OFF))).toHaveLength(0);
  });

  test("pushes what it wrote to the person's phone", async () => {
    const token = `tok-announce-${crypto.randomUUID()}`;
    await db.insert(schema.pushDevices).values({
      userId: people.users.get(WITH_ACCOUNT)!,
      token,
      platform: "ios",
      sessionHash: "t",
    });
    const { sender, tokens } = recordingSender();
    const result = await announce(
      [finger(WITH_ACCOUNT, `uji-push-${crypto.randomUUID()}`)],
      { now: NOW, sender }
    );
    await result.delivery;
    expect(tokens).toContain(token);
  });

  test("never throws: a notice the database refuses is logged and dropped", async () => {
    const broken: Notice = {
      ...finger(WITH_ACCOUNT, `uji-broken-${crypto.randomUUID()}`),
      // Not a date: the insert fails.
      date: "not-a-date",
    };
    const result = await announce([broken], { now: NOW, sender: null });
    expect(result.written).toBe(0);
  });

  test("an empty list touches nothing", async () => {
    const result = await announce([], { now: NOW, sender: null });
    expect(result.written).toBe(0);
  });
});
