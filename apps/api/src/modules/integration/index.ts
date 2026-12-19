/**
 * The integration module: a group that only mounts its two nested modules.
 *
 * - `clients/`: the admin of Integration clients (`/v1/integration-clients`),
 *   behind the user macro and the `integrations` menu.
 * - `employees/`: the public integration API (`/v1/integrations`) another
 *   service reads with a token, and the `integration` macro that checks it.
 *
 * They share nothing directly: the token helpers and `normalizeIp` are in
 * `@utils`, the queries in `IntegrationClientRepository`. There is no service
 * and no route here (`.claude/rules/modules.md`).
 */

import { Elysia } from "elysia";

import { ClientsModule } from "./clients/index";
import { IntegrationEmployeesModule } from "./employees/index";

export const IntegrationModule = new Elysia()
  .use(ClientsModule)
  .use(IntegrationEmployeesModule);
