import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ESLint } from "eslint";

import {
  LEGACY_CONSOLE_CALLERS,
  LEGACY_CONTROLLER_DB_IMPORTS,
  LEGACY_MODULE_IMPORTS,
} from "../apps/api/eslint/legacy.mjs";
import {
  LAYER_FILES,
  LAYER_IGNORES,
} from "../apps/api/eslint/module-boundaries.mjs";
import { MODULE_CONTROLLERS } from "../apps/api/eslint/module-controllers.mjs";
import {
  NO_CONSOLE_FILES,
  NO_CONSOLE_IGNORES,
} from "../apps/api/eslint/no-console.mjs";

/**
 * The seam is the repository's own ESLint configuration (`eslint.config.mjs`),
 * driven through ESLint's Node API: a snippet is linted as if it sat at a given
 * path and the messages that come out are what is asserted (spec #248). Nothing
 * here reads the config's internals.
 */
setDefaultTimeout(120_000);

const root = join(import.meta.dir, "..");
const eslint = new ESLint({ cwd: root });

async function lint(filePath: string, code: string, linter = eslint) {
  const [result] = await linter.lintText(code, {
    filePath: join(root, filePath),
  });
  return result!.messages;
}

const CROSS_MODULE = "universe-api/no-cross-module-import";
const DB_IN_CONTROLLER = "universe-api/no-db-in-controller";
const REPOSITORY_IN_CONTROLLER = "universe-api/no-repository-in-controller";
const only = (messages: { ruleId: string | null }[], ruleId: string) =>
  messages.filter((m) => m.ruleId === ruleId);

const NO_CONSOLE = "no-restricted-globals";
const logs = `export function f(): void {\n  console.log("x");\n}\n`;

const API = "apps/api/src";
const importsService = `import { currentSpareRide } from "../allocation/service";\nexport const used = currentSpareRide;\n`;

describe("modules do not import each other", () => {
  test("a module importing another module's service.ts is an error that names its rule file", async () => {
    const found = only(
      await lint(`${API}/modules/fleet/zz-new.ts`, importsService),
      CROSS_MODULE
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("ADR-0016");
  });

  test("so is an import of another module's model.ts or of one of its other files", async () => {
    const code =
      `import { a } from "../allocation/model";\nimport { b } from "../allocation/actual";\n` +
      `export const used = [a, b];\n`;
    expect(
      only(await lint(`${API}/modules/fleet/zz-new.ts`, code), CROSS_MODULE)
    ).toHaveLength(2);
  });

  test("importing the modules folder itself is a crossing too", async () => {
    const code = `import * as all from "../modules";\nexport const used = all;\n`;
    expect(
      only(await lint(`${API}/modules/fleet/zz-new.ts`, code), CROSS_MODULE)
    ).toHaveLength(1);
    expect(
      only(await lint(`${API}/libs/zz-new.ts`, code), CROSS_MODULE)
    ).toHaveLength(1);
  });

  test("a module importing a file of its own module passes", async () => {
    const code = `import { x } from "./service";\nexport const used = x;\n`;
    expect(
      only(await lint(`${API}/modules/fleet/zz-new.ts`, code), CROSS_MODULE)
    ).toHaveLength(0);
  });

  test("shared code in libs/ importing a module is an error too", async () => {
    const code = `import { x } from "../modules/fleet/model";\nexport const used = x;\n`;
    expect(
      only(await lint(`${API}/libs/zz-new.ts`, code), CROSS_MODULE)
    ).toHaveLength(1);
  });

  test("a module importing shared code in libs/ passes", async () => {
    const code = `import { page } from "../../libs/page";\nexport const used = page;\n`;
    expect(
      only(await lint(`${API}/modules/fleet/zz-new.ts`, code), CROSS_MODULE)
    ).toHaveLength(0);
  });

  test("the composition root and the tests may import modules", async () => {
    const fromApp = `import { x } from "./modules/fleet/index";\nexport const used = x;\n`;
    expect(
      only(await lint(`${API}/app.ts`, fromApp), CROSS_MODULE)
    ).toHaveLength(0);
    expect(
      only(
        await lint(`${API}/modules/fleet/test/zz-new.test.ts`, importsService),
        CROSS_MODULE
      )
    ).toHaveLength(0);
  });

  test("a legacy import on the list passes, one that is not on it does not", async () => {
    // fleet/index.ts imports allocation/service today, so it is pinned.
    expect(Object.keys(LEGACY_MODULE_IMPORTS)).toContain(
      "modules/fleet/index.ts"
    );
    const pinned = await lint(`${API}/modules/fleet/index.ts`, importsService);
    expect(only(pinned, CROSS_MODULE)).toHaveLength(0);
    const unpinned = `import { x } from "../ticket/service";\nexport const used = x;\n`;
    expect(
      only(await lint(`${API}/modules/fleet/index.ts`, unpinned), CROSS_MODULE)
    ).toHaveLength(1);
  });
});

describe("a group mounts its nested modules and they do not import each other", () => {
  const mounts =
    `import { ClientsModule } from "./clients/index";\n` +
    `import { IntegrationEmployeesModule } from "./employees/index";\n` +
    `export const used = [ClientsModule, IntegrationEmployeesModule];\n`;

  test("the group's own index.ts may import its nested modules", async () => {
    expect(
      only(
        await lint(`${API}/modules/integration/index.ts`, mounts),
        CROSS_MODULE
      )
    ).toHaveLength(0);
  });

  test("another file of the group may not", async () => {
    expect(
      only(
        await lint(`${API}/modules/integration/zz-new.ts`, mounts),
        CROSS_MODULE
      )
    ).toHaveLength(2);
  });

  test("a nested module importing its sibling is an error", async () => {
    const code = `import { x } from "../employees/service";\nexport const used = x;\n`;
    const found = only(
      await lint(`${API}/modules/integration/clients/service.ts`, code),
      CROSS_MODULE
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("integration/employees");
  });

  test("a nested module importing its own files passes", async () => {
    const code = `import { x } from "./schema";\nexport const used = x;\n`;
    expect(
      only(
        await lint(`${API}/modules/integration/clients/service.ts`, code),
        CROSS_MODULE
      )
    ).toHaveLength(0);
  });

  test("a module outside the group may not import a nested module", async () => {
    const code = `import { x } from "../integration/clients/service";\nexport const used = x;\n`;
    expect(
      only(await lint(`${API}/modules/fleet/zz-new.ts`, code), CROSS_MODULE)
    ).toHaveLength(1);
  });

  test("no integration file is on a legacy list", () => {
    const listed = [
      ...Object.keys(LEGACY_MODULE_IMPORTS),
      ...LEGACY_CONTROLLER_DB_IMPORTS,
      ...LEGACY_CONSOLE_CALLERS,
    ];
    expect(listed.filter((file) => file.includes("integration"))).toEqual([]);
  });
});

describe("controllers do not import the database client", () => {
  const client = `import { db } from "../../db/index";\nexport const used = db;\n`;

  test("a new controller importing db is an error that names its rule file", async () => {
    const found = only(
      await lint(`${API}/modules/zz-new/index.ts`, client),
      DB_IN_CONTROLLER
    );
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain("ADR-0016");
  });

  test("so is a second controller the module lists, and a file it does not list may import db", async () => {
    expect(MODULE_CONTROLLERS.allocation).toContain("import");
    // `allocation/import.ts` is a listed controller that does not import db today.
    expect(
      only(
        await lint(`${API}/modules/allocation/import.ts`, client),
        DB_IN_CONTROLLER
      )
    ).toHaveLength(1);
    expect(
      only(
        await lint(`${API}/modules/allocation/zz-new.ts`, client),
        DB_IN_CONTROLLER
      )
    ).toHaveLength(0);
  });

  test("a controller taking only the schema or the unique-violation helper passes", async () => {
    const code = `import { isUniqueViolation, schema } from "../../db/index";\nexport const used = [isUniqueViolation, schema];\n`;
    expect(
      only(await lint(`${API}/modules/zz-new/index.ts`, code), DB_IN_CONTROLLER)
    ).toHaveLength(0);
  });

  test("a string-literal import specifier does not crash the rule", async () => {
    const code = `import { "db" as client } from "../../db/index";\nexport const used = client;\n`;
    expect(
      only(await lint(`${API}/modules/zz-new/index.ts`, code), DB_IN_CONTROLLER)
    ).toHaveLength(1);
    const other = `import { "schema" as s } from "../../db/index";\nexport const used = s;\n`;
    expect(
      only(
        await lint(`${API}/modules/zz-new/index.ts`, other),
        DB_IN_CONTROLLER
      )
    ).toHaveLength(0);
  });

  test("a type-only import of db does not take the client", async () => {
    const whole = `import type { db } from "../../db/index";\nexport type Used = typeof db;\n`;
    const inline = `import { type db } from "../../db/index";\nexport type Used = typeof db;\n`;
    for (const code of [whole, inline]) {
      expect(
        only(
          await lint(`${API}/modules/zz-new/index.ts`, code),
          DB_IN_CONTROLLER
        )
      ).toHaveLength(0);
    }
  });

  test("a service or a repository may import db", async () => {
    expect(
      only(
        await lint(`${API}/modules/zz-new/service.ts`, client),
        DB_IN_CONTROLLER
      )
    ).toHaveLength(0);
    expect(
      only(
        await lint(`${API}/libs/repositories/zz-new.repository.ts`, client),
        DB_IN_CONTROLLER
      )
    ).toHaveLength(0);
  });

  test("a legacy controller on the list passes", async () => {
    expect(LEGACY_CONTROLLER_DB_IMPORTS).toContain("modules/fleet/index.ts");
    expect(
      only(
        await lint(`${API}/modules/fleet/index.ts`, client),
        DB_IN_CONTROLLER
      )
    ).toHaveLength(0);
  });
});

/**
 * The lists only shrink. A strict linter drops them, so every violation a file
 * still has shows; each list entry must match one exactly, which makes a fixed
 * file's entry fail here until it is deleted.
 */
describe("the legacy lists only shrink", () => {
  const strict = new ESLint({
    cwd: root,
    overrideConfig: [
      {
        files: LAYER_FILES,
        ignores: LAYER_IGNORES,
        rules: {
          [CROSS_MODULE]: ["error", { legacy: {} }],
          [DB_IN_CONTROLLER]: [
            "error",
            { controllers: MODULE_CONTROLLERS, legacy: [] },
          ],
        },
      },
      {
        files: NO_CONSOLE_FILES,
        ignores: NO_CONSOLE_IGNORES,
        rules: {
          [NO_CONSOLE]: ["error", { name: "console", message: "stale check" }],
        },
      },
    ],
  });
  const read = (file: string) => {
    const path = join(root, API, file);
    expect(
      existsSync(path),
      `${file} is listed but gone: delete its entry`
    ).toBe(true);
    return readFileSync(path, "utf8");
  };

  test("each module import on the list is still made", async () => {
    for (const [file, targets] of Object.entries(LEGACY_MODULE_IMPORTS)) {
      const messages = await lint(`${API}/${file}`, read(file), strict);
      const still = new Set(
        only(messages, CROSS_MODULE).map(
          (m) => /imports "([^"]+)"/.exec(m.message)![1]
        )
      );
      expect(
        [...still].sort(),
        `${file}: delete the entries that are gone`
      ).toEqual([...targets].sort());
    }
  });

  test("each controller on the list still imports the database client", async () => {
    for (const file of LEGACY_CONTROLLER_DB_IMPORTS) {
      const messages = await lint(`${API}/${file}`, read(file), strict);
      expect(
        only(messages, DB_IN_CONTROLLER).length,
        `${file} no longer imports db: delete its entry`
      ).toBeGreaterThan(0);
    }
  });

  test("each file on the console list still calls console", async () => {
    for (const file of LEGACY_CONSOLE_CALLERS) {
      const messages = await lint(`${API}/${file}`, read(file), strict);
      expect(
        only(messages, NO_CONSOLE).length,
        `${file} no longer calls console: delete its entry`
      ).toBeGreaterThan(0);
    }
  });
});

describe("a controller cannot reach the database client another way", () => {
  const controller = `${API}/modules/zz-new/index.ts`;

  test("a dynamic import of the db folder is an error", async () => {
    const code = `export const used = (await import("../../db/index")).db;\n`;
    expect(only(await lint(controller, code), DB_IN_CONTROLLER)).toHaveLength(
      1
    );
  });

  test("so is re-exporting db, by name or with export *", async () => {
    const named = `export { db } from "../../db/index";\n`;
    const all = `export * from "../../db/index";\n`;
    expect(only(await lint(controller, named), DB_IN_CONTROLLER)).toHaveLength(
      1
    );
    expect(only(await lint(controller, all), DB_IN_CONTROLLER)).toHaveLength(1);
  });

  test("re-exporting only the schema is not", async () => {
    const code = `export { schema } from "../../db/index";\n`;
    expect(only(await lint(controller, code), DB_IN_CONTROLLER)).toHaveLength(
      0
    );
  });
});

describe("controllers do not import a repository", () => {
  const controller = `${API}/modules/zz-new/index.ts`;
  const byAlias = `import { EmployeeRepository } from "@repositories";\nexport const used = EmployeeRepository;\n`;
  const refusals = async (file: string, code: string) =>
    only(await lint(file, code), REPOSITORY_IN_CONTROLLER);

  test("an import through the alias is an error that names its rule file", async () => {
    const found = await refusals(controller, byAlias);
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain(".claude/rules/handlers.md");
  });

  test("so is reaching it by path, by re-export or with import()", async () => {
    for (const code of [
      `import { x } from "@repositories/employee.repository";\nexport const used = x;\n`,
      `import { x } from "../../libs/repositories/index";\nexport const used = x;\n`,
      `import * as all from "../../libs/repositories";\nexport const used = all;\n`,
      `export { EmployeeRepository } from "@repositories";\n`,
      `export * from "@repositories";\n`,
      `export const used = await import("@repositories");\n`,
      `import { type A, b } from "@repositories";\nexport const used: A = b;\n`,
    ]) {
      expect(await refusals(controller, code), code).toHaveLength(1);
    }
  });

  test("a type-only import passes", async () => {
    for (const code of [
      `import type { ScopeColumns } from "@repositories";\nexport type Used = ScopeColumns;\n`,
      `import { type ScopeColumns } from "@repositories";\nexport type Used = ScopeColumns;\n`,
      `export type { ScopeColumns } from "@repositories";\n`,
    ]) {
      expect(await refusals(controller, code), code).toHaveLength(0);
    }
  });

  test("a controller excused for the database client is not excused here", async () => {
    expect(LEGACY_CONTROLLER_DB_IMPORTS).toContain("modules/roster/index.ts");
    expect(LEGACY_CONTROLLER_DB_IMPORTS).toContain("modules/ticket/id-card.ts");
    for (const file of ["roster/index.ts", "ticket/id-card.ts"]) {
      expect(
        await refusals(`${API}/modules/${file}`, byAlias),
        file
      ).toHaveLength(1);
    }
  });

  test("a service, a module's other files and another bucket pass", async () => {
    for (const file of ["modules/zz-new/service.ts", "modules/ticket/issue.ts"])
      expect(await refusals(`${API}/${file}`, byAlias), file).toHaveLength(0);
    const utils = `import { hashPassword } from "@utils";\nexport const used = hashPassword;\n`;
    expect(await refusals(controller, utils)).toHaveLength(0);
  });
});

describe("a legacy file is pinned to the imports it has, not to a module", () => {
  const issue = `${API}/modules/ticket/issue.ts`;

  test("a new import from a module the file already imports is an error", async () => {
    // ticket/issue.ts imports allocation/service today.
    const pinned = `import { a } from "../allocation/service";\nexport const used = a;\n`;
    expect(only(await lint(issue, pinned), CROSS_MODULE)).toHaveLength(0);
    const grown = `import { b } from "../allocation/zz-new-file";\nexport const used = b;\n`;
    expect(only(await lint(issue, grown), CROSS_MODULE)).toHaveLength(1);
  });
});

describe("the API does not call console", () => {
  test("a new file calling console is an error that names its rule file and the logger", async () => {
    const found = only(await lint(`${API}/libs/zz-new.ts`, logs), NO_CONSOLE);
    expect(found).toHaveLength(1);
    expect(found[0]!.message).toContain(".claude/rules/clean-code.md");
    expect(found[0]!.message).toContain("@logger");
  });

  test("a file on the legacy list passes, one that is not on it does not", async () => {
    // libs/redis.ts logs its connection errors with console today.
    expect(LEGACY_CONSOLE_CALLERS).toContain("libs/redis.ts");
    expect(
      only(await lint(`${API}/libs/redis.ts`, logs), NO_CONSOLE)
    ).toHaveLength(0);
    expect(
      only(await lint(`${API}/libs/zz-new.ts`, logs), NO_CONSOLE)
    ).toHaveLength(1);
  });

  test("scripts, the seeds and the bootstrap pass", async () => {
    for (const file of [
      "apps/api/scripts/zz-new.ts",
      `${API}/db/seed.ts`,
      `${API}/db/seed-master.ts`,
      `${API}/db/bootstrap.ts`,
    ]) {
      expect(only(await lint(file, logs), NO_CONSOLE), file).toHaveLength(0);
    }
  });
});
