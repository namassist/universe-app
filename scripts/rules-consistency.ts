import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SCOPE = "apps/api/**";
const INDEX = "README.md";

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

/** True when the leading front matter lists a `paths` entry covering `apps/api/**`. */
function declaresScope(markdown: string): boolean {
  const front = /^---\n([\s\S]*?)\n---/.exec(markdown)?.[1];
  if (!front) return false;
  return /^paths:/m.test(front) && front.includes(SCOPE);
}

/**
 * Problems in a rules folder: the README must index every rule file and no file
 * that is missing, every relative link must resolve, and every rule file but the
 * README must declare the `apps/api/**` scope. An empty list is a consistent folder.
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
    if (file !== INDEX && !declaresScope(text)) {
      problems.push(`${file} does not declare paths covering ${SCOPE}`);
    }
  }
  return problems;
}
