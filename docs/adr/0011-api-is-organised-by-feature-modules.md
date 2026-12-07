# The API is organised by feature modules, migrated one module at a time

`apps/api/src` follows Elysia's feature-based layout: each feature is a folder under `src/modules/<feature>/` holding its controller (`index.ts`, an Elysia instance), `model.ts` (TypeBox schemas and types), `service.ts` (logic, plain functions) and its own `test/`. Shared infrastructure lives in `src/libs/` and shared Elysia plugins in `src/plugins/`; `db/` and `env.ts` stay put for now.

We deviate from the Elysia guide in two places: the folder is `modules/`, not `routes/` (the old flat `routes/` holds 98 files and stays until it is empty, so one name never means two layouts), and tests sit in a `test/` inside each module rather than one global `test/`, so a feature stays in one folder. Cross-feature tests (e.g. OpenAPI) live in `src/test/`.

A module may import another only through that module's `service.ts` or `model.ts`, never its `index.ts`; domain code must not import from a route. We migrate one module per PR, moving files and fixing imports only, and each PR must show an empty before/after OpenAPI diff. A rewrite was rejected: the API contract must not change and mobile builds in the field cannot be updated in lockstep.

Order: `app.ts` split and `libs/` first, then `points` as the pilot, leaf modules next, `allocation` and `muster` last. `ops/` becomes `operations-center`, `sources/` becomes `external-sources` (ADR-0007), and `derive.ts` becomes `readiness/derive-readings.ts`.
