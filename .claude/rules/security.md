---
paths:
  - "apps/api/**"
---

# Security

1. **Never accept a privilege field (`role`) in a request body.** Beyond the
   obvious, `t.Optional(t.UnionEnum([...]))` injects the _first_ enum value
   when the field is absent — an optional `role` silently made every signup an
   admin. `t.Optional(t.String())` and `t.Optional(t.Union([t.Literal…]))` do
   not do this; `UnionEnum` needs an explicit `{ default: … }` if you must use
   it.
2. **Every protected route declares the auth macro.** The web proxy and shell
   are user experience; the macro in `src/plugins/auth.ts` is the boundary.
   Write routes must respect the caller's **scope** (`all`/`dept`/`self`) the
   same way read routes do — the dept-scope bug class came from write routes
   reaching past it.
3. **Sessions and cookies**: httpOnly session cookie, Redis-backed. Kiosk
   devices use their own cookie and principal — never mix the two.
