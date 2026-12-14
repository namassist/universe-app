import { describe, expect, test } from "bun:test";

import {
  ORIGIN_PRINTER,
  printerFromChoice,
  reprintPrinterOptions,
} from "./reprint-printers";

/* AsyncSelect given `options` keeps the ones whose label or sub holds the
   typed text; the printers must be findable under that rule. */
const filterLocal = (
  opts: { value: string; label: string; sub?: string }[],
  q: string
) =>
  opts.filter(
    (o) =>
      o.label.toLowerCase().includes(q.toLowerCase()) ||
      Boolean(o.sub?.toLowerCase().includes(q.toLowerCase()))
  );

const printers = [
  { id: "p1", name: "EPSON-01", ip: "10.1.0.11", machine: "Gerbang Utara" },
  { id: "p2", name: "EPSON-02", ip: "10.1.0.12", machine: null },
  { id: "p3", name: "STAR-07", ip: "10.2.5.7", machine: "Bengkel" },
];

describe("the reprint dialog's printer options", () => {
  test("the first option is the printer the slip first went to, named", () => {
    const [first] = reprintPrinterOptions(printers, "Printer asal", "EPSON-02");
    expect(first).toEqual({
      value: ORIGIN_PRINTER,
      label: "Printer asal (EPSON-02)",
    });
  });

  test("with no known origin printer it is just the word", () => {
    const [first] = reprintPrinterOptions(printers, "Printer asal", null);
    expect(first.label).toBe("Printer asal");
  });

  test("every printer follows, by id, with its IP beside it", () => {
    const rest = reprintPrinterOptions(printers, "Printer asal", null).slice(1);
    expect(rest.map((o) => o.value)).toEqual(["p1", "p2", "p3"]);
    expect(rest.map((o) => o.sub)).toEqual([
      "10.1.0.11",
      "10.1.0.12",
      "10.2.5.7",
    ]);
  });

  test("a printer with a machine shows both, one without shows its name", () => {
    const rest = reprintPrinterOptions(printers, "Printer asal", null).slice(1);
    expect(rest[0].label).toBe("Gerbang Utara · EPSON-01");
    expect(rest[1].label).toBe("EPSON-02");
  });

  test("a machine named after its printer is not said twice", () => {
    const [, only] = reprintPrinterOptions(
      [
        {
          id: "p9",
          name: "Mesin 1 KM 31",
          ip: "10.0.0.1",
          machine: "Mesin 1 KM 31",
        },
      ],
      "Printer asal",
      null
    );
    expect(only.label).toBe("Mesin 1 KM 31");
  });

  test("typing narrows by name, machine or IP", () => {
    const opts = reprintPrinterOptions(printers, "Printer asal", null);
    const hits = (q: string) => filterLocal(opts, q).map((o) => o.value);
    expect(hits("star")).toEqual(["p3"]);
    expect(hits("gerbang")).toEqual(["p1"]);
    expect(hits("10.1.0")).toEqual(["p1", "p2"]);
    expect(hits("")).toHaveLength(4);
  });
});

describe("what the dialog sends", () => {
  test("the origin choice sends no printer id", () => {
    expect(printerFromChoice(ORIGIN_PRINTER)).toBe("");
  });
  test("another printer sends its own id", () => {
    expect(printerFromChoice("p3")).toBe("p3");
  });
});
