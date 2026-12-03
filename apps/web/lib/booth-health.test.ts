import { describe, expect, test } from "bun:test";

import {
  boothHealthView,
  isBoothProblem,
  READINESS_OPTIONS,
  readinessTags,
  type BoothHealth,
  type Readiness,
} from "./booth-health";
import { id } from "./i18n/id";

describe("how a booth's health reads on screen", () => {
  test("only a ready booth is not a problem", () => {
    expect(isBoothProblem("ready")).toBe(false);
    for (const h of [
      "offline",
      "printer_offline",
      "printer_inactive",
      "no_printer",
    ] as const)
      expect(isBoothProblem(h)).toBe(true);
  });

  test("a dead printer says so, rather than calling the machine offline", () => {
    expect(id[boothHealthView("printer_offline").label]).toBe("Printer mati");
    expect(id[boothHealthView("offline").label]).toBe("Offline");
  });

  test("a booth without a printer is told apart from one with a dead printer", () => {
    expect(id[boothHealthView("no_printer").label]).toBe("Tanpa printer");
    expect(id[boothHealthView("printer_inactive").label]).toBe(
      "Printer nonaktif"
    );
  });

  test("a device not yet probed is never called dead", () => {
    expect(id[boothHealthView("unchecked").label]).toBe("Belum dicek");
    expect(boothHealthView("unchecked").variant).toBe("neutral");
    expect(isBoothProblem("unchecked")).toBe(true);
  });

  test("problems are red or amber, ready is green", () => {
    expect(boothHealthView("ready").variant).toBe("success");
    expect(boothHealthView("offline").variant).toBe("danger");
    expect(boothHealthView("printer_offline").variant).toBe("danger");
    expect(boothHealthView("no_printer").variant).toBe("warning");
  });
});

describe("the readiness tags the registry page filters on", () => {
  const active = (health: BoothHealth) => ({ active: true, health });
  const has = (health: BoothHealth, tag: Readiness) =>
    readinessTags(active(health)).includes(tag);

  test("ready is the machine and its printer both answering, nothing else", () => {
    expect(readinessTags(active("ready"))).toEqual(["ready"]);
    expect(has("printer_offline", "ready")).toBe(false);
  });

  test("problem gathers every way a tap does not become a slip", () => {
    for (const h of [
      "offline",
      "printer_offline",
      "printer_inactive",
      "no_printer",
      "unchecked",
    ] as const)
      expect(has(h, "problem")).toBe(true);
    expect(has("ready", "problem")).toBe(false);
  });

  /* The two halves of "online salah satu" are kept apart: they send a
     technician to different devices. */
  test("a dead machine and a dead printer are separate choices", () => {
    expect(has("offline", "offline")).toBe(true);
    expect(has("printer_offline", "offline")).toBe(false);
    expect(has("printer_offline", "printer_offline")).toBe(true);
  });

  test("a missing or switched-off printer is one choice — a setting, not an outage", () => {
    expect(has("no_printer", "setting")).toBe(true);
    expect(has("printer_inactive", "setting")).toBe(true);
    expect(has("printer_offline", "setting")).toBe(false);
  });

  test("a machine not yet probed is its own choice, and a problem", () => {
    expect(readinessTags(active("unchecked"))).toEqual([
      "problem",
      "unchecked",
    ]);
  });

  /* An inactive machine is not probed, so it has no readiness to match. */
  test("an inactive machine carries no readiness at all", () => {
    expect(readinessTags({ active: false, health: "ready" })).toEqual([]);
    expect(readinessTags({ active: false, health: "offline" })).toEqual([]);
  });

  test("every tag is offered, the four details under one heading", () => {
    expect(READINESS_OPTIONS.map((o) => o.value)).toEqual([
      "ready",
      "problem",
      "offline",
      "printer_offline",
      "setting",
      "unchecked",
    ]);
    expect(
      READINESS_OPTIONS.filter((o) => o.detail).map((o) => o.value)
    ).toEqual(["offline", "printer_offline", "setting", "unchecked"]);
  });
});
