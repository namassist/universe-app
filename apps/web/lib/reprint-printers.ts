import type { AsyncOption } from "@/components/ui/async-select";

/**
 * The reprint dialog's printer list, as the searchable select takes it.
 *
 * The select filters on label and sub, so the label carries the machine and the
 * printer's name and the sub carries the IP: typing any of the three finds it.
 */

/** The choice that sends no printer id: the printer the slip first went to. */
export const ORIGIN_PRINTER = "origin";

export function reprintPrinterOptions(
  printers: readonly {
    id: string;
    name: string;
    ip: string;
    machine: string | null;
  }[],
  originLabel: string,
  originPrinter: string | null
): AsyncOption[] {
  return [
    {
      value: ORIGIN_PRINTER,
      label: originPrinter ? `${originLabel} (${originPrinter})` : originLabel,
    },
    ...printers.map((p) => ({
      value: p.id,
      // The machine is usually named after its printer: say it once then.
      label:
        p.machine && p.machine !== p.name ? `${p.machine} · ${p.name}` : p.name,
      sub: p.ip,
    })),
  ];
}

/** What goes to the API: "" (no `printerId`) for the origin, else the id. */
export const printerFromChoice = (choice: string) =>
  choice === ORIGIN_PRINTER ? "" : choice;
