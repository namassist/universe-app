import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SCOPE = "apps/api/**";
const INDEX = "README.md";
const TSCONFIG = "apps/api/tsconfig.json";
/** The web checks the API's sources for their types, so it repeats the aliases. */
const WEB_TSCONFIG = "apps/web/tsconfig.json";
const LIBS = "apps/api/src/libs";
/** The two rule files that carry a table of every alias. */
const ALIAS_TABLES = ["imports-and-naming.md", "shared-code.md"];

/** Markdown with fenced code and inline code removed, so examples are not links. */
function prose(markdown: string): string {
  return markdown.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "");
}

/** The relative link targets of a markdown file, anchors stripped. */
function relativeLinks(markdown: string): string[] {
  const targets: string[] = [];
  for (const match of prose(markdown).matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = match[1]!;
    if (/^([a-z][a-z0-9+.-]*:|#)/i.test(target)) continue;
    targets.push(target.split("#")[0]!);
  }
  return targets.filter(Boolean);
}

/** The entries of the front matter's `paths` key, block list or inline array. */
function pathsOf(front: string): string[] {
  const lines = front.split("\n");
  const at = lines.findIndex((line) => /^paths:/.test(line));
  if (at === -1) return [];
  const unquote = (value: string) =>
    value.trim().replace(/^(["'])(.*)\1$/, "$2");
  const inline = /^paths:\s*\[(.*)\]\s*$/.exec(lines[at]!);
  if (inline) return inline[1]!.split(",").map(unquote);
  const entries: string[] = [];
  for (const line of lines.slice(at + 1)) {
    const item = /^\s+-\s+(.*)$/.exec(line);
    if (!item) break;
    entries.push(unquote(item[1]!));
  }
  return entries;
}

/** True when the leading front matter lists a `paths` entry covering `apps/api/**`. */
function declaresScope(markdown: string): boolean {
  const front = /^---\n([\s\S]*?)\n---/.exec(markdown)?.[1];
  return front !== undefined && pathsOf(front).includes(SCOPE);
}

/**
 * Problems in a rules folder: the README must index every rule file and no file
 * that is missing, every relative link must resolve, and every rule file, the
 * README included, must declare the `apps/api/**` scope. An empty list is a consistent folder.
 */
export function rulesProblems(dir: string): string[] {
  const problems: string[] = [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".md"));
  const rules = files.filter((f) => f !== INDEX);

  const index = readFileSync(join(dir, INDEX), "utf8");
  const indexed = new Set(
    relativeLinks(index)
      .filter((t) => /^\.\/[^/]+\.md$/.test(t))
      .map((t) => t.slice(2))
  );
  for (const rule of rules) {
    if (!indexed.has(rule)) problems.push(`${INDEX} does not index ${rule}`);
  }
  for (const name of indexed) {
    if (!existsSync(join(dir, name)))
      problems.push(`${INDEX} indexes ${name}, which does not exist`);
  }

  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    for (const target of relativeLinks(text)) {
      if (!existsSync(resolve(dirname(join(dir, file)), target))) {
        problems.push(`${file} links to ${target}, which does not exist`);
      }
    }
    if (!declaresScope(text)) {
      problems.push(`${file} does not declare paths covering ${SCOPE}`);
    }
  }
  return problems;
}

/** The aliases a table lists: the cells that hold one bare alias and nothing else. */
function tabledAliases(markdown: string): Set<string> {
  const aliases = new Set<string>();
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|")) continue;
    for (const cell of line.split("|")) {
      const alias = /^`(@[a-z][\w-]*)`$/.exec(cell.trim())?.[1];
      if (alias) aliases.add(alias);
    }
  }
  return aliases;
}

/**
 * The bare aliases (`@utils`, no slash) a rule file names in inline code or in a
 * fenced example. A scoped package (`@elysiajs/openapi`) has a slash and an
 * e-mail address has a name before the `@`, so neither is one.
 */
function namedAliases(markdown: string): Set<string> {
  const code = markdown.match(/^```[\s\S]*?^```|`[^`\n]+`/gm) ?? [];
  const found = code.flatMap((span) => [
    ...span.matchAll(/(?<![\w./@-])@[a-z][\w-]*(?![\w/-])/g),
  ]);
  return new Set(found.map((match) => match[0]));
}

/** The `paths` of a tsconfig. */
function compilerPaths(file: string): Record<string, string[]> {
  const config = JSON.parse(readFileSync(file, "utf8")) as {
    compilerOptions: { paths: Record<string, string[]> };
  };
  return config.compilerOptions.paths;
}

/**
 * Where the path aliases of `apps/api` disagree: the `paths` of its tsconfig and
 * of the web's, the bucket folders of `src/libs/` (every folder but `test/`) and
 * the rules. An empty list means an alias a rule names is one an agent can import.
 */
export function aliasProblems(root: string): string[] {
  const problems: string[] = [];
  const paths = compilerPaths(join(root, TSCONFIG));
  const webPaths = compilerPaths(join(root, WEB_TSCONFIG));
  const api = dirname(join(root, TSCONFIG));
  const web = dirname(join(root, WEB_TSCONFIG));

  for (const [alias, targets] of Object.entries(paths)) {
    for (const target of targets) {
      if (!existsSync(join(api, target)))
        problems.push(`${alias} points at ${target}, which does not exist`);
    }
  }
  const libs = join(root, LIBS);
  const ofTheApi = Object.keys(webPaths).filter((alias) =>
    webPaths[alias]!.some((target) => resolve(web, target).startsWith(libs))
  );
  for (const alias of [
    ...new Set([...Object.keys(paths), ...ofTheApi]),
  ].sort()) {
    const files = (targets: string[] = [], from: string) =>
      targets.map((target) => resolve(from, target)).join();
    if (files(paths[alias], api) !== files(webPaths[alias], web))
      problems.push(`${alias} is not the same file in ${WEB_TSCONFIG}`);
  }

  const aliased = new Set(
    Object.values(paths).flatMap((targets) =>
      targets.map((target) => resolve(api, target))
    )
  );
  const buckets = readdirSync(join(root, LIBS), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "test")
    .map((entry) => entry.name)
    .sort();
  for (const bucket of buckets) {
    const barrel = join(root, LIBS, bucket, "index.ts");
    if (!existsSync(barrel))
      problems.push(`libs/${bucket} has no index.ts barrel`);
    if (!aliased.has(barrel))
      problems.push(`libs/${bucket} has no alias in ${TSCONFIG}`);
  }

  const rules = join(root, ".claude", "rules");
  for (const file of ALIAS_TABLES) {
    const listed = tabledAliases(readFileSync(join(rules, file), "utf8"));
    for (const alias of Object.keys(paths)) {
      if (!listed.has(alias))
        problems.push(`the table of ${file} does not list ${alias}`);
    }
  }
  for (const file of readdirSync(rules)
    .filter((f) => f.endsWith(".md"))
    .sort()) {
    for (const alias of namedAliases(readFileSync(join(rules, file), "utf8"))) {
      if (!(alias in paths))
        problems.push(`${file} names ${alias}, which is not an alias`);
    }
  }
  return problems;
}
