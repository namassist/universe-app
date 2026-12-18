# New API code is handler, service, repository, and modules do not import each other

Since 2026-12-18 new code in `apps/api` follows the layering of [aolus-software/clean-elysia](https://github.com/aolus-software/clean-elysia), recorded here (spec #245). The rules are the reason for this record; what follows is why we chose them and where we differ from the reference.

An agent imitates the code around it, and the code around it mixed routes, Drizzle queries and business rules in files of a thousand lines: 32 controllers import the database client (19 of them to query inline), 11 files are over 1000 lines, and `libs/schemas.ts` holds 150 schemas of which 110 are used by one module. The owner wants to give one prompt ("build feature X") and get every file in the right layer without steering. That needs rules an agent loads, and a linter for the two mistakes that are copied most.

**The layers.** A handler (`index.ts`) does HTTP only and calls one service function. A service (`service.ts`, a plain object) holds business rules and owns transactions. A repository (`libs/repositories/<entity>.repository.ts`, a factory function) is the only code that writes Drizzle queries. A module is `index.ts`, `schema.ts`, `service.ts` and `test/`; a feature too big for that splits into nested modules of the same shape.

**Modules import no other module.** What two modules need moves to `libs/`: `libs/repositories` for queries, `libs/domain` for business logic, other buckets by function, each with a tsconfig alias and an `index.ts` barrel. This reverses ADR-0011's rule that `service.ts` is the door between modules, for new code. A rule with no exception is one an agent can follow and a linter can check; the door was a conditional rule, and its barrels were what closed load-order cycles. The reference has no bucket for business logic shared between modules (its modules are small CRUD); `libs/domain` is ours.

**Where we differ from the reference.**

- Repositories live in `libs/repositories`, as in the reference, but nothing in `libs/` imports a module.
- The reference enforces layers in prose only. We keep a linter, because the point is that an agent does not cross a boundary unnoticed: `universe-api/no-cross-module-import` and `universe-api/no-db-in-controller` (`apps/api/eslint/`). No other layer rule is machine-checked, and there is no file-size gate (the reference has none).
- The response and error shape stay as the API has them: data returned unwrapped, refusals as `{ code, message }`. The reference wraps every response in an envelope. The owner plans to move our responses, with the web app, to one consistent shape; that is a contract change for the phone and is its own decision.
- A service reports a refusal by throwing a `Refusal` of its module (status and body); the handler maps it. The reference has shared error classes and a global handler; adopting them changes the contract's error bodies.

**Legacy.** Nothing was moved. The code that predates this record is a known exception, and new code follows the rules whatever its neighbours do. The exceptions:

- Imports between modules, and a handful from `libs/`, `plugins/`, `db/seed.ts` and `index.ts` into a module: 152 import statements, pinned as 150 file-to-specifier pairs in `apps/api/eslint/legacy.mjs`. An entry names the specifier, so a legacy file cannot add a new import from a module it already imports.
- 32 controllers that import the database client, pinned in the same file.
- Controllers that hold queries and business rules; `service.ts` as a barrel other modules import.
- The single-use schemas in `libs/schemas.ts`, and the flat files of `libs/` (`page.ts`, `nik.ts`, ...), which are not in buckets.
- `plugins/auth.ts`, which imports the auth module.

Each module migrates in its own spec; its entries leave `legacy.mjs` and a script test (`scripts/eslint-layers.test.ts`) fails on an entry whose file no longer breaks the rule, so the lists only shrink.

**Rejected.** Keeping `service.ts` as the door and only adding layers inside modules: it leaves two kinds of cross-module access and the barrel cycles. Copying the reference whole, including its envelope and error classes: it changes the frozen contract, and shipped phone builds cannot follow in lockstep.
