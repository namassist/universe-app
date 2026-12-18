/**
 * The whole API's OpenAPI document as an API tool imports it (Bruno, Postman,
 * Insomnia), for exercising routes by hand (#285).
 *
 * The app's own document (`/openapi/json`) is the contract `openapi:check`
 * holds to `docs/openapi-baseline.json`, and it is left as it is. This copy of
 * it is rewritten into the 3.0 its header claims (`libs/openapi-30.ts`),
 * names the local API as its server, and puts on each guarded operation the
 * cookie its guard reads, which the guard macro records on the route
 * (`marksGuard` in `plugins/auth.ts`). `bun run openapi:export` writes it to
 * a gitignored file: it is generated from the code each time and never
 * committed, so it cannot drift.
 */

import { app } from "./app";
import { env } from "./env";
import { as30 } from "./libs/openapi-30";
import { ROUTE_GUARD, type RouteGuard } from "./plugins/auth";

/** Relative to `apps/api`; gitignored. */
export const API_SPEC_PATH = "openapi/universe-api.openapi.json";

type Json = Record<string, unknown>;
type Operation = Json & { security?: unknown[] };
type Spec = Json & {
  paths: Record<string, Record<string, Operation>>;
  components?: Json & { securitySchemes?: Record<string, Json> };
};

/** `/v1/roles/:id` as the document writes it, `/v1/roles/{id}`. */
const documentPath = (path: string) => path.replace(/:(\w+)\??/g, "{$1}");

/** The guard of every guarded operation, keyed `method path`. */
function guards(): Map<string, RouteGuard> {
  const found = new Map<string, RouteGuard>();
  for (const route of app.routes) {
    const guard = Reflect.get(route.hooks, ROUTE_GUARD) as
      RouteGuard | undefined;
    if (guard)
      found.set(
        `${route.method.toLowerCase()} ${documentPath(route.path)}`,
        guard
      );
  }
  return found;
}

export async function buildApiSpec(): Promise<Json> {
  const response = await app.handle(
    new Request("http://localhost/openapi/json")
  );
  const spec = as30(await response.json()) as Spec;
  const guarded = guards();
  const schemes = Object.fromEntries(
    [...guarded.values()].map(({ scheme, cookie }) => [
      scheme,
      { type: "apiKey", in: "cookie", name: cookie },
    ])
  );

  const paths = Object.fromEntries(
    Object.entries(spec.paths).map(([path, methods]) => [
      path,
      Object.fromEntries(
        Object.entries(methods).map(([method, operation]) => {
          const guard = guarded.get(`${method} ${path}`);
          if (!guard) return [method, operation];
          guarded.delete(`${method} ${path}`);
          return [method, { ...operation, security: [{ [guard.scheme]: [] }] }];
        })
      ),
    ])
  );
  // A guarded route the document names differently would be exported as open.
  if (guarded.size)
    throw new Error(
      `Guarded routes missing from the document: ${[...guarded.keys()].join(", ")}`
    );

  return {
    ...spec,
    servers: [{ url: `http://localhost:${env.PORT}`, description: "Local" }],
    paths,
    components: {
      ...spec.components,
      securitySchemes: {
        ...spec.components?.securitySchemes,
        ...schemes,
      },
    },
  };
}
