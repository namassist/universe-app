/**
 * Three ESLint rules that keep the API's layers honest (spec #248, ADR-0016):
 *
 *  - `no-cross-module-import`: a module does not import another module, through
 *    any of its files. What two modules both need is lifted into `libs/`
 *    (`libs/domain` for business logic, `libs/repositories` for queries).
 *  - `no-db-in-controller`: a controller does not import the database client; it
 *    calls a service, which calls a repository.
 *  - `no-repository-in-controller`: nor does it import a repository, through the
 *    `@repositories` alias or a relative path (spec #274). No file predates this
 *    one, so it has no legacy list, and the controllers excused for the database
 *    client are not excused here.
 *
 * The first two take the offenders that predate them as options (`apps/api/eslint/legacy.mjs`).
 * A listed entry is allowed to keep its import, and the list only shrinks: the
 * script test fails when an entry no longer violates the rule.
 *
 * The rules read paths, not the import graph: a specifier is resolved against the
 * linted file's folder, so only relative imports are seen, which is how the API
 * imports its own code outside the buckets of `libs/`. The one alias a rule reads
 * is `@repositories`.
 */

import fs from "node:fs";
import path from "node:path";

/**
 * The files the three rules apply to. `app.ts` composes the controllers, and so
 * does `openapi-integration.ts`, which mounts the integration `employees` module
 * alone to build the document handed to other teams; tests (the cross-feature ones under
 * `src/test`, and any module's `test/` folder) mount what they drive. Those are
 * exempt.
 */
export const LAYER_FILES = ["apps/api/src/**/*.ts"];
export const LAYER_IGNORES = [
  "apps/api/src/app.ts",
  "apps/api/src/openapi-integration.ts",
  "apps/api/src/test/**",
  "apps/api/src/**/test/**",
  "apps/api/src/**/*.test.ts",
];

const SRC_MARKER = `${path.sep}apps${path.sep}api${path.sep}src`;

/** The `apps/api/src` folder a linted file sits in, or null outside it. */
function sourceRoot(filename) {
  const at = filename.indexOf(SRC_MARKER + path.sep);
  return at === -1 ? null : filename.slice(0, at + SRC_MARKER.length);
}

/**
 * Folders of `modules/` that only group nested modules: no `service.ts` of their
 * own, one or more subfolders that have one. Read from disk on every linted file,
 * so a new group needs no registration and a long-lived editor server sees it.
 */
function groupsOf(src) {
  const modules = path.join(src, "modules");
  const groups = new Set();
  for (const entry of fs.readdirSync(modules, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(modules, entry.name);
    if (fs.existsSync(path.join(folder, "service.ts"))) continue;
    const hasChild = fs
      .readdirSync(folder, { withFileTypes: true })
      .some(
        (child) =>
          child.isDirectory() &&
          fs.existsSync(path.join(folder, child.name, "service.ts"))
      );
    if (hasChild) groups.add(entry.name);
  }
  return groups;
}

/**
 * The module a path under `modules/` belongs to: its first folder, or
 * `group/child` when the first folder only groups nested modules. A file that
 * sits directly in a group belongs to the group itself.
 */
function moduleOf(relative, groups) {
  const parts = relative.split(path.sep);
  const [top, second] = parts;
  if (groups.has(top) && parts.length > 2) return `${top}/${second}`;
  return top;
}

/** A path inside `apps/api/src`, as a posix path (the key of the legacy lists). */
function keyOf(filename, src) {
  return path.relative(src, filename).split(path.sep).join("/");
}

/** What a relative specifier points at, as an absolute path without extension. */
function resolveRelative(specifier, filename) {
  if (!specifier.startsWith(".")) return null;
  return path.resolve(path.dirname(filename), specifier);
}

/** JSON schema of a list of strings, shared by the options of the rules. */
const stringList = { type: "array", items: { type: "string" } };

/** Every static place a file names another file: import, re-export, import(). */
function onEachSource(visit) {
  return {
    ImportDeclaration: (node) => visit(node, node.source),
    ExportAllDeclaration: (node) => visit(node, node.source),
    ExportNamedDeclaration: (node) => node.source && visit(node, node.source),
    ImportExpression: (node) =>
      node.source.type === "Literal" && visit(node, node.source),
  };
}

export const noCrossModuleImport = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          legacy: {
            type: "object",
            additionalProperties: stringList,
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      crossing:
        'Modules do not import each other: {{from}} imports "{{specifier}}" (module "{{to}}"). Lift what both need into libs/domain (business logic) or libs/repositories (queries). Rule: ADR-0016.',
    },
  },
  create(context) {
    const filename = context.filename;
    const src = sourceRoot(filename);
    if (!src) return {};
    const legacy = context.options[0]?.legacy ?? {};
    const groups = groupsOf(src);
    const modulesDir = path.join(src, "modules") + path.sep;
    const importer = filename.startsWith(modulesDir)
      ? moduleOf(filename.slice(modulesDir.length), groups)
      : null;
    const from = keyOf(filename, src);

    return onEachSource((node, source) => {
      const specifier = String(source.value);
      const resolved = resolveRelative(specifier, filename);
      if (!resolved) return;
      // `import "../modules"` names the folder itself, which is no module's file.
      const isFolder = resolved + path.sep === modulesDir;
      if (!isFolder && !resolved.startsWith(modulesDir)) return;
      const target = isFolder
        ? "modules"
        : moduleOf(resolved.slice(modulesDir.length), groups);
      if (target === importer) return;
      // A group mounts its nested modules: its own `index.ts` may import theirs.
      if (
        importer &&
        from === `modules/${importer}/index.ts` &&
        target.startsWith(`${importer}/`)
      ) {
        return;
      }
      if (legacy[from]?.includes(specifier)) return;
      context.report({
        node,
        messageId: "crossing",
        data: { from, specifier, to: target },
      });
    });
  },
};

/**
 * Is this file a controller? A module's `index.ts` is one; a module with more
 * lists the others (`MODULE_CONTROLLERS` in the root config).
 */
function isController(filename, src, controllers) {
  const modulesDir = path.join(src, "modules") + path.sep;
  if (!filename.startsWith(modulesDir)) return false;
  const relative = filename.slice(modulesDir.length);
  if (path.basename(relative) === "index.ts") return true;
  const [top, ...rest] = relative.split(path.sep);
  return Boolean(
    controllers[top]?.includes(path.basename(relative, ".ts")) &&
    rest.length === 1
  );
}

export const noDbInController = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          controllers: {
            type: "object",
            additionalProperties: stringList,
          },
          legacy: stringList,
        },
        additionalProperties: false,
      },
    ],
    messages: {
      client:
        "A controller does not import the database client: call a service, which calls a repository. Rule: ADR-0016.",
    },
  },
  create(context) {
    const filename = context.filename;
    const src = sourceRoot(filename);
    if (!src) return {};
    const { controllers = {}, legacy = [] } = context.options[0] ?? {};
    if (!isController(filename, src, controllers)) return {};
    if (legacy.includes(keyOf(filename, src))) return {};

    const dbDir = path.join(src, "db");
    return onEachSource((node, source) => {
      const resolved = resolveRelative(String(source.value), filename);
      if (!resolved) return;
      if (resolved !== dbDir && !resolved.startsWith(dbDir + path.sep)) return;
      if (takesClient(node)) context.report({ node, messageId: "client" });
    });
  },
};

/** The alias of `libs/repositories`, as `apps/api/tsconfig.json` names it. */
const REPOSITORIES = "@repositories";

export const noRepositoryInController = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          controllers: {
            type: "object",
            additionalProperties: stringList,
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      repository:
        "A controller does not import a repository: call a service, which calls the repository. Rule: .claude/rules/handlers.md, ADR-0016.",
    },
  },
  create(context) {
    const filename = context.filename;
    const src = sourceRoot(filename);
    if (!src) return {};
    const { controllers = {} } = context.options[0] ?? {};
    if (!isController(filename, src, controllers)) return {};

    const folder = path.join(src, "libs", "repositories");
    return onEachSource((node, source) => {
      const specifier = String(source.value);
      const resolved = resolveRelative(specifier, filename);
      const named = resolved
        ? resolved === folder || resolved.startsWith(folder + path.sep)
        : specifier === REPOSITORIES ||
          specifier.startsWith(`${REPOSITORIES}/`);
      if (named && !isTypeOnly(node))
        context.report({ node, messageId: "repository" });
    });
  },
};

/** Does this import or re-export carry types alone, so nothing of it runs? */
function isTypeOnly(node) {
  if (node.importKind === "type" || node.exportKind === "type") return true;
  const named = node.specifiers ?? [];
  return (
    named.length > 0 &&
    named.every(
      (specifier) =>
        specifier.importKind === "type" || specifier.exportKind === "type"
    )
  );
}

/** The name of an import or export specifier side: an identifier or a string literal. */
function nameOf(node) {
  return node.type === "Literal" ? node.value : node.name;
}

/**
 * Does this import, re-export or `import()` of the db folder hand over the
 * client? A named import or export of anything but `db` (the schema, the
 * violation helpers) does not, and neither does a type-only one; a namespace, `export *` or a dynamic
 * import might, so they count.
 */
function takesClient(node) {
  switch (node.type) {
    case "ImportDeclaration":
      if (node.importKind === "type") return false;
      return node.specifiers.some(
        (specifier) =>
          specifier.type !== "ImportSpecifier" ||
          (specifier.importKind !== "type" &&
            nameOf(specifier.imported) === "db")
      );
    case "ExportNamedDeclaration":
      if (node.exportKind === "type") return false;
      return node.specifiers.some(
        (specifier) =>
          specifier.exportKind !== "type" && nameOf(specifier.local) === "db"
      );
    default:
      return true;
  }
}

export default {
  rules: {
    "no-cross-module-import": noCrossModuleImport,
    "no-db-in-controller": noDbInController,
    "no-repository-in-controller": noRepositoryInController,
  },
};
