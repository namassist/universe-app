# New API code is handler, service, repository, and modules do not import each other

Since 2026-12-18 new code in `apps/api` follows the layering of [aolus-software/clean-elysia](https://github.com/aolus-software/clean-elysia), recorded here (spec #248). The rules are the reason for this record; what follows is why we chose them and where we differ from the reference.

An agent imitates the code around it, and the code around it mixed routes, Drizzle queries and business rules in files of a thousand lines: 32 controllers import the database client (19 of them to query inline), 11 files are over 1000 lines, and `libs/schemas.ts` holds 150 schemas of which 110 are used by one module. The owner wants to give one prompt ("build feature X") and get every file in the right layer without steering. That needs rules an agent loads, and a linter for the two mistakes that are copied most.

**The layers.** A handler (`index.ts`) does HTTP only and calls one service function. A service (`service.ts`, a plain object) holds business rules and owns transactions. A repository (`libs/repositories/<entity>.repository.ts`, a factory function) is the only code that writes Drizzle queries. A module is `index.ts`, `schema.ts`, `service.ts` and `test/`; a feature too big for that splits into nested modules of the same shape.

**Modules import no other module.** What two modules need moves to `libs/`: `libs/repositories` for queries, `libs/domain` for business logic, other buckets by function, each with a tsconfig alias and an `index.ts` barrel. This reverses ADR-0011's rule that `service.ts` is the door between modules, for new code. A rule with no exception is one an agent can follow and a linter can check; the door was a conditional rule, and its barrels were what closed load-order cycles. The reference has no bucket for business logic shared between modules (its modules are small CRUD); `libs/domain` is ours.

**Where we differ from the reference.**

- Repositories live in `libs/repositories`, as in the reference, but nothing in `libs/` imports a module.
- The reference enforces layers in prose only. We keep a linter, because the point is that an agent does not cross a boundary unnoticed: `universe-api/no-cross-module-import` and `universe-api/no-db-in-controller` (`apps/api/eslint/`), joined by `universe-api/no-repository-in-controller` in spec #274. The one other machine-checked layer rule is ADR-0011's `no-restricted-imports` block in `eslint.config.mjs` (domain code of a module does not import its own controllers); the rest of the layering is prose, and there is no file-size gate (the reference has none).
- The response and error shape were first kept as the API had them (data returned unwrapped, refusals as `{ code, message }`); the reference wraps every response in an envelope. Superseded by the 2026-12-18 section below.
- A service first reported a refusal by throwing a `Refusal` of its module (status and body), which the handler mapped. The reference has shared error classes and a global handler. Superseded by the 2026-12-18 section below.

**Legacy.** Nothing was moved. The code that predates this record is a known exception, and new code follows the rules whatever its neighbours do. The exceptions:

- Imports between modules, and a handful from `libs/`, `plugins/`, `db/seed.ts` and `index.ts` into a module: 117 import statements, pinned as 117 file-to-specifier pairs in `apps/api/eslint/legacy.mjs` (152 and 150 when this was written; spec #274 moved four files off the auth module, spec #297 seven off the master module, spec #310 one off the integration module, #308 twenty-one off the muster service). An entry names the specifier, so a legacy file cannot add a new import from a module it already imports.
- 28 controllers that import the database client, pinned in the same file (32 when this was written; the roles routes left it in #289, the master controller in spec #297, the public integration routes in #313 and the integration client routes in #314).
- Controllers that hold queries and business rules; `service.ts` as a barrel other modules import.
- The single-use schemas in `libs/schemas.ts`, and the flat files of `libs/` (`page.ts`, `nik.ts`, ...), which are not in buckets.
- `plugins/auth.ts`, which imports the auth module.

Each module migrates in its own spec; its entries leave `legacy.mjs` and a script test (`scripts/eslint-layers.test.ts`) fails on an entry whose file no longer breaks the rule, so the lists only shrink. `legacy.mjs` also holds the files that still call `console` (ADR-0017), under the same rule.

**Rejected.** Keeping `service.ts` as the door and only adding layers inside modules: it leaves two kinds of cross-module access and the barrel cycles. Copying the reference whole, including its envelope and error classes: it changes the frozen contract, and shipped phone builds cannot follow in lockstep.

## Amendment 2026-12-18: response shape and refusals follow the reference

Spec #248 (re-grill of the rules, decisions on #245) reverses the two bullets above that kept the old shape. The code follows in the refactor (#247), which moves `apps/api` and `apps/web` (and the integration clients) together in one release.

- **Response shape.** Every response moves to the reference envelope `{ status, success, message, data }`, and an error adds a word `code`. List shape and filter grammar are the reference's too (see the amendments to ADR-0012 and ADR-0013).
- **Refusals are thrown** with the reference's six error classes (400, 401, 403, 404, 422, 429), each with a word `code`; a global handler maps them. A service no longer throws a module `Refusal`.
- **Business conflict is 422**, not 409 (the reference's reasoning: the request is well-formed but the state refuses it).
- **`/v1/mobile/*` is the named exception.** It keeps `{ code, message }` and 409, because shipped phone builds cannot follow in lockstep.
- **Reconciled.** The "Rejected" note above that copying the reference whole, envelope and error classes included, was rejected is overtaken for the envelope and error classes; what stays ours is the linter, `libs/domain`, no imports between modules, and the other deviations listed above.

## Amendment 2026-12-19: the integration module

Spec #310 builds the integration module to these rules. "The integration clients" in the amendment above means the admin screen (`/v1/integration-clients/*`), which takes the envelope, `{ data, meta }` and thrown refusals like every other route. The public integration API (`/v1/integrations/*`) keeps its bare success bodies, its page `{ data, page, limit, total }` and its query, as ADR-0012 says ("Integration API unchanged"), because the services that read it are not deployed with us. Its refusals are thrown like every other route's, which only adds `status`, `success` and `data: null` to the error body: the `code`, `message` and HTTP status do not change. `errors-and-responses.md` names this beside the mobile exception.
