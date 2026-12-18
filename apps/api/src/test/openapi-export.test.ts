/**
 * The document `bun run openapi:export` writes for Bruno, Postman or
 * Insomnia (`src/openapi-export.ts`).
 *
 * What must hold: a 3.0 reader takes it as it is (no 3.1 form under the 3.0
 * header), it says where the API runs, a tool knows which operations send
 * the session cookie, and it does not depend on what has run before.
 */

import { describe, expect, test } from "bun:test";

import { app } from "../app";
import { env } from "../env";
import { buildApiSpec } from "../openapi-export";

type Json = Record<string, unknown>;
type Spec = {
  openapi: string;
  servers: { url: string; description: string }[];
  paths: Record<string, Record<string, Json & { security?: unknown }>>;
  components: { securitySchemes: Record<string, Json> };
};

describe("buildApiSpec", () => {
  test("uses no 3.1-only schema forms under its 3.0 header", async () => {
    const spec = (await buildApiSpec()) as Spec;
    expect(spec.openapi.startsWith("3.0")).toBe(true);
    const found = new Set<string>();
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object") return;
      const n = node as Json;
      if (n.type === "null") found.add("type: null");
      if (Array.isArray(n.type)) found.add("type array");
      if ("const" in n && "type" in n) found.add("const");
      if ("patternProperties" in n) found.add("patternProperties");
      if ("examples" in n && "type" in n) found.add("schema examples");
      Object.values(n).forEach(walk);
    };
    walk(spec.paths);
    expect([...found]).toEqual([]);
  });

  test("names the API this checkout runs as its server", async () => {
    const spec = (await buildApiSpec()) as Spec;
    expect(spec.servers).toEqual([
      { url: `http://localhost:${env.PORT}`, description: "Local" },
    ]);
  });

  test("declares the session cookie a tool sends after logging in", async () => {
    const spec = (await buildApiSpec()) as Spec;
    expect(spec.components.securitySchemes.sessionCookie).toMatchObject({
      type: "apiKey",
      in: "cookie",
      name: "universe_session",
    });
  });

  test("puts the session cookie on a gated operation", async () => {
    const spec = (await buildApiSpec()) as Spec;
    expect(spec.paths["/v1/roles/"]!.get!.security).toEqual([
      { sessionCookie: [] },
    ]);
  });

  test("every operation but the open ones names the credential it takes", async () => {
    // Read from each route's declaration, not from the document: a new open
    // route is a security decision, and it lands here on purpose.
    const OPEN = [
      "GET /health",
      "GET /v1/devices/pair/{token}",
      "GET /v1/mobile/releases/{id}/apk",
      "GET /v1/mobile/version",
      "POST /v1/auth/login",
      "POST /v1/ops/session",
    ];
    // Behind their own credential, not the account session.
    const OWN = {
      "DELETE /v1/ops/session": [{ opsCookie: [] }],
      "GET /v1/ops/overview": [{ opsCookie: [] }],
      "GET /v1/ops/session": [{ opsCookie: [] }],
      "GET /v1/integrations/employees": [{ integrationToken: [] }],
      "GET /v1/integrations/employees/{nik}": [{ integrationToken: [] }],
      "GET /v1/integrations/employees/{nik}/photo": [{ integrationToken: [] }],
    };

    const spec = (await buildApiSpec()) as Spec;
    const open: string[] = [];
    const own: Record<string, unknown> = {};
    let session = 0;
    for (const [path, methods] of Object.entries(spec.paths))
      for (const [method, operation] of Object.entries(methods)) {
        const name = `${method.toUpperCase()} ${path}`;
        const security = JSON.stringify(operation.security);
        if (security === undefined) open.push(name);
        else if (security === JSON.stringify([{ sessionCookie: [] }]))
          session++;
        else own[name] = operation.security;
      }

    expect(open.sort()).toEqual(OPEN);
    expect(own).toEqual(OWN);
    expect(session).toBeGreaterThan(200);
  });

  test("declares the Operations Center's own cookie", async () => {
    const spec = (await buildApiSpec()) as Spec;
    expect(spec.components.securitySchemes.opsCookie).toMatchObject({
      type: "apiKey",
      in: "cookie",
      name: "universe_ops",
    });
  });
});

describe("stability", () => {
  test("is the same before and after the routes have served a request", async () => {
    // Elysia compiles a route's validators on first use and, in doing so,
    // writes `additionalProperties: false` into its schemas; the document
    // must not depend on which test or request ran first.
    const before = await buildApiSpec();
    // Refused at the session gate: touches no table.
    await app.handle(new Request("http://localhost/v1/roles/?page=1"));
    await app.handle(
      new Request("http://localhost/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      })
    );
    expect(await buildApiSpec()).toEqual(before);
  });
});
