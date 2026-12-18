import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { aliasProblems, rulesProblems } from "./rules-consistency";

/**
 * The rules folder `.claude/rules/` must stay internally consistent (spec #248):
 * the README indexes every rule file and nothing that is not there, every
 * relative link between rule files resolves, and every rule file is scoped to
 * `apps/api/**`. The prose itself is reviewed, not tested.
 */
const realRules = join(import.meta.dir, "..", ".claude", "rules");
const temps: string[] = [];
const scoped = '---\npaths:\n  - "apps/api/**"\n---\n\n';

/**
 * A throwaway copy of the real folder, so a test can break it freely. It sits
 * at `<temp>/.claude/rules` with `<temp>/docs` linked to the repo's docs, so
 * the links from a rule file to an ADR still resolve.
 */
function copyOfRules(): string {
  const root = mkdtempSync(join(tmpdir(), "rules-"));
  temps.push(root);
  const dir = join(root, ".claude", "rules");
  cpSync(realRules, dir, { recursive: true });
  symlinkSync(join(realRules, "..", "..", "docs"), join(root, "docs"));
  return dir;
}

afterEach(() => {
  for (const dir of temps.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("rules folder", () => {
  test("the real folder is consistent", () => {
    expect(rulesProblems(realRules)).toEqual([]);
  });

  test("a rule file the README does not index is reported", () => {
    const dir = copyOfRules();
    writeFileSync(
      join(dir, "orphan.md"),
      '---\npaths:\n  - "apps/api/**"\n---\n\n# Orphan\n'
    );
    expect(rulesProblems(dir)).toEqual(["README.md does not index orphan.md"]);
  });

  test("an indexed file that does not exist is reported", () => {
    const dir = copyOfRules();
    rmSync(join(dir, "testing.md"));
    const problems = rulesProblems(dir);
    expect(problems).toContain(
      "README.md indexes testing.md, which does not exist"
    );
  });

  test("a broken relative link is reported with its file", () => {
    const dir = copyOfRules();
    writeFileSync(
      join(dir, "orphan.md"),
      '---\npaths:\n  - "apps/api/**"\n---\n\nSee [gone](./gone.md).\n'
    );
    writeFileSync(
      join(dir, "README.md"),
      `${scoped}[orphan](./orphan.md)\n` + realIndexLinks()
    );
    expect(rulesProblems(dir)).toEqual([
      "orphan.md links to ./gone.md, which does not exist",
    ]);
  });

  test("links inside code fences and external links are ignored", () => {
    const dir = copyOfRules();
    writeFileSync(
      join(dir, "orphan.md"),
      '---\npaths:\n  - "apps/api/**"\n---\n\n```md\n[x](./nope.md)\n```\n[ext](https://example.com/a.md) [top](#top)\n'
    );
    writeFileSync(
      join(dir, "README.md"),
      `${scoped}[orphan](./orphan.md)\n${realIndexLinks()}`
    );
    expect(rulesProblems(dir)).toEqual([]);
  });

  test("a rule file without the apps/api scope is reported", () => {
    const dir = copyOfRules();
    writeFileSync(join(dir, "testing.md"), "# Testing\n\nNo front matter.\n");
    expect(rulesProblems(dir)).toEqual([
      "testing.md does not declare paths covering apps/api/**",
    ]);
  });

  test("the README is checked for the scope too", () => {
    const dir = copyOfRules();
    const readme = join(dir, "README.md");
    writeFileSync(
      readme,
      readFileSync(readme, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "")
    );
    expect(rulesProblems(dir)).toEqual([
      "README.md does not declare paths covering apps/api/**",
    ]);
  });

  test("the scope must be an entry of paths, not any mention in the front matter", () => {
    const dir = copyOfRules();
    writeFileSync(
      join(dir, "testing.md"),
      '---\ndescription: "applies to apps/api/** only"\npaths:\n  - "apps/web/**"\n---\n\n# Testing\n'
    );
    expect(rulesProblems(dir)).toEqual([
      "testing.md does not declare paths covering apps/api/**",
    ]);
  });

  test("a scope entry written without quotes, or inline, is accepted", () => {
    const dir = copyOfRules();
    writeFileSync(
      join(dir, "testing.md"),
      "---\npaths:\n  - apps/api/**\n---\n"
    );
    writeFileSync(
      join(dir, "security.md"),
      '---\npaths: ["apps/api/**"]\n---\n'
    );
    expect(rulesProblems(dir)).toEqual([]);
  });
});

/** The README's links, so a test can add one file to the index. */
function realIndexLinks(): string {
  return readdirSync(realRules)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .map((f) => `[${f}](./${f})`)
    .join("\n");
}

/**
 * The path aliases have three places that must agree (spec #274): the `paths` of
 * the API's tsconfig, the bucket folders under `libs/`, and the rules, which
 * tell an agent what to import.
 */
describe("path aliases", () => {
  const repo = join(import.meta.dir, "..");

  /** A throwaway copy of the parts of the repo the check reads. */
  function copyOfRepo(): string {
    const root = mkdtempSync(join(tmpdir(), "aliases-"));
    temps.push(root);
    for (const part of [
      "apps/api/tsconfig.json",
      "apps/web/tsconfig.json",
      "apps/api/src/libs",
      ".claude/rules",
    ])
      cpSync(join(repo, part), join(root, part), { recursive: true });
    return root;
  }

  /** Rewrite one file of a copy; the text replaced must be there. */
  function edit(root: string, file: string, from: string | RegExp, to: string) {
    const path = join(root, file);
    const before = readFileSync(path, "utf8");
    const after = before.replace(from, to);
    expect(after, `${file} has nothing matching ${from}`).not.toBe(before);
    writeFileSync(path, after);
  }

  test("the real repository agrees with itself", () => {
    expect(aliasProblems(repo)).toEqual([]);
  });

  test("an alias whose barrel is gone is reported", () => {
    const root = copyOfRepo();
    edit(
      root,
      "apps/api/tsconfig.json",
      "./src/libs/utils/index.ts",
      "./src/libs/utils/main.ts"
    );
    expect(aliasProblems(root)).toContain(
      "@utils points at ./src/libs/utils/main.ts, which does not exist"
    );
  });

  test("a bucket folder without a barrel or an alias is reported for both", () => {
    const root = copyOfRepo();
    mkdirSync(join(root, "apps/api/src/libs/mailer"));
    expect(aliasProblems(root)).toEqual([
      "libs/mailer has no index.ts barrel",
      "libs/mailer has no alias in apps/api/tsconfig.json",
    ]);
  });

  test("an alias the web's tsconfig lacks, or points elsewhere, is reported", () => {
    // The web checks the API's sources for their types, under its own `paths`.
    const root = copyOfRepo();
    edit(root, "apps/web/tsconfig.json", /^.*"@utils".*\n/m, "");
    edit(root, "apps/web/tsconfig.json", "libs/errors/", "libs/types/");
    expect(aliasProblems(root)).toEqual([
      "@errors is not the same file in apps/web/tsconfig.json",
      "@utils is not the same file in apps/web/tsconfig.json",
    ]);
  });

  test("so is one the web still has after the API dropped it", () => {
    const root = copyOfRepo();
    edit(
      root,
      "apps/web/tsconfig.json",
      '"@logger":',
      '"@mailer": ["../api/src/libs/logger/index.ts"],\n      "@logger":'
    );
    expect(aliasProblems(root)).toEqual([
      "@mailer is not the same file in apps/web/tsconfig.json",
    ]);
  });

  test("a table row for an alias that does not exist is reported", () => {
    for (const file of ["imports-and-naming.md", "shared-code.md"]) {
      const root = copyOfRepo();
      edit(
        root,
        `.claude/rules/${file}`,
        /^(\|.*`@errors`.*\n)/m,
        "$1| `@mailer` | `src/libs/mailer/index.ts` |\n"
      );
      expect(aliasProblems(root)).toEqual([
        `${file} names @mailer, which is not an alias`,
      ]);
    }
  });

  test("an alias missing from one of the two tables is reported with the file", () => {
    for (const file of ["imports-and-naming.md", "shared-code.md"]) {
      const root = copyOfRepo();
      edit(root, `.claude/rules/${file}`, /^\|.*`@errors`.*\n/m, "");
      expect(aliasProblems(root)).toEqual([
        `the table of ${file} does not list @errors`,
      ]);
    }
  });

  test("an alias a rule names in prose or in an example but that does not exist is reported", () => {
    for (const text of [
      "Sort by `defaultSort` (from `@default`).",
      '```ts\nimport { defaultSort } from "@default";\n```',
    ]) {
      const root = copyOfRepo();
      writeFileSync(
        join(root, ".claude/rules/testing.md"),
        `${scoped}${text}\n`
      );
      expect(aliasProblems(root)).toEqual([
        "testing.md names @default, which is not an alias",
      ]);
    }
  });

  test("packages, e-mail addresses and plain prose are not aliases", () => {
    const root = copyOfRepo();
    writeFileSync(
      join(root, ".claude/rules/testing.md"),
      `${scoped}Use \`@elysiajs/openapi\`, \`@universe/contracts\` and \`zz@uji.local\`; ask @someone.\n`
    );
    expect(aliasProblems(root)).toEqual([]);
  });
});
