/**
 * Address spelling and the allow-list check. Pure.
 */

import { describe, expect, test } from "bun:test";

import { ipAllowed, normalizeIp } from "@utils";

describe("ipAllowed", () => {
  test("an empty list admits any address", () => {
    expect(ipAllowed("192.168.151.40", [])).toBe(true);
    expect(ipAllowed(null, [])).toBe(true);
  });

  test("a list admits only its addresses", () => {
    const list = ["192.168.151.40", "192.168.151.41"];
    expect(ipAllowed("192.168.151.41", list)).toBe(true);
    expect(ipAllowed("192.168.151.42", list)).toBe(false);
  });

  test("an unknown address is refused when the list is not empty", () => {
    expect(ipAllowed(null, ["192.168.151.40"])).toBe(false);
  });

  test("an IPv4 address arriving IPv6-mapped is the same address", () => {
    expect(ipAllowed("::ffff:192.168.151.40", ["192.168.151.40"])).toBe(true);
  });
});

describe("normalizeIp", () => {
  test("leaves an IPv4 address as it is", () => {
    expect(normalizeIp("192.168.151.40")).toBe("192.168.151.40");
  });

  test("unmaps an IPv4 address however the socket spelled it", () => {
    expect(normalizeIp("::ffff:192.168.1.5")).toBe("192.168.1.5");
    expect(normalizeIp("::FFFF:192.168.1.5")).toBe("192.168.1.5");
    expect(normalizeIp("::ffff:c0a8:105")).toBe("192.168.1.5");
  });

  test("gives one spelling to every way of writing an IPv6 address", () => {
    expect(normalizeIp("0:0:0:0:0:0:0:1")).toBe("::1");
    expect(normalizeIp("FE80:0000:0000:0000:0000:0000:0000:0001")).toBe(
      "fe80::1"
    );
  });

  test("is null for anything that is not an address", () => {
    expect(normalizeIp("server-hris")).toBeNull();
    expect(normalizeIp("")).toBeNull();
  });
});

describe("ipAllowed, across spellings", () => {
  test("an IPv6 entry matches the address however it arrives", () => {
    expect(ipAllowed("::1", ["0:0:0:0:0:0:0:1"])).toBe(true);
  });

  test("a hex-mapped IPv4 peer matches its dotted entry", () => {
    expect(ipAllowed("::ffff:c0a8:105", ["192.168.1.5"])).toBe(true);
  });
});
