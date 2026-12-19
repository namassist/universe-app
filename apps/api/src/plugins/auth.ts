/**
 * The authorization boundary (design D7 and D10).
 *
 * Every guarded route declares the menu slug and mode it requires; the macro
 * resolves the session, loads the cached principal and permission set, and
 * injects `principal`. Declaring it per route is also what keeps the generated
 * OpenAPI spec accurate, which is what a mobile client generates from.
 *
 * The web proxy and shell are user experience. This is the boundary.
 */

import { Elysia } from "elysia";
import {
  PASSWORD_CHANGE_REQUIRED,
  type AccessMode,
  type EffectivePermissions,
  type MenuSlug,
  type SessionPrincipal,
  type UserPrincipal,
} from "@universe/contracts";

import {
  type CachedUser,
  DEVICE_COOKIE,
  SESSION_COOKIE,
  type SessionRecord,
  actingAs,
  deleteSession,
  loadDevice,
  loadPermissions,
  loadUser,
  resolveSession,
} from "../modules/auth/service";

/**
 * A route's params after its schema has accepted them. The macro cannot know
 * which route it is on, so a resolver checks the value it reads.
 */
export type RouteParams = Readonly<Record<string, unknown>>;

/** The menu, or menus, that open the route for these params. */
export type MenuResolver = (params: RouteParams) => MenuSlug | MenuSlug[];

export type AuthOptions = {
  /**
   * The menu this route belongs to. A list means any one of them authorizes it.
   * A function picks the menu, or the list, from the params, for a path that
   * serves several menus; an empty list opens the route to nobody.
   */
  menu: MenuSlug | MenuSlug[] | MenuResolver;
  mode: AccessMode;
  /**
   * Display data only. A device session is still refused on any mutating
   * method, so this widens reads and nothing else.
   */
  allowDevice?: boolean;
};

/**
 * `manage` satisfies a `view` requirement; `view` never satisfies `manage`.
 * Anything that is not a mode satisfies neither.
 */
function satisfies(held: AccessMode | undefined, need: AccessMode): boolean {
  return held === "manage" || (held === "view" && need === "view");
}

function granted(
  permissions: EffectivePermissions,
  options: AuthOptions,
  params: RouteParams
): boolean {
  const menu =
    typeof options.menu === "function" ? options.menu(params) : options.menu;
  const menus = Array.isArray(menu) ? menu : [menu];
  return menus.some((m) => satisfies(permissions[m], options.mode));
}

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * The cookie a guarded route reads, written on the route by its macro so the
 * OpenAPI export (`src/openapi-export.ts`) can put it on the operation as a
 * security scheme. Read off `app.routes`; nothing at request time reads it,
 * and the committed document does not carry it.
 */
export const ROUTE_GUARD = Symbol("route guard");
export type RouteGuard = { scheme: string; cookie: string };

/** A macro's `introspect`: Elysia calls it with the options of each route. */
export const marksGuard =
  (scheme: string, cookie: string) =>
  (route: object): void => {
    Reflect.set(route, ROUTE_GUARD, { scheme, cookie } satisfies RouteGuard);
  };

const marksSession = marksGuard("sessionCookie", SESSION_COOKIE);

type SessionSource = {
  cookie: Record<string, { value?: string | undefined } | undefined>;
  headers: Record<string, string | undefined>;
};

/** Cookie and bearer carry the same opaque id and resolve identically. */
function presentedIds({ cookie, headers }: SessionSource): {
  user: string | null;
  device: string | null;
} {
  const bearer = headers.authorization?.startsWith("Bearer ")
    ? headers.authorization.slice("Bearer ".length).trim()
    : null;
  return {
    user: cookie[SESSION_COOKIE]?.value ?? bearer ?? null,
    device: cookie[DEVICE_COOKIE]?.value ?? null,
  };
}

const unauthorized = { code: "unauthenticated", message: "Sesi tidak valid" };
const forbidden = { code: "forbidden", message: "Akses ditolak" };

/** The account as login and switch-role answer it: always a person. */
export function toUserPrincipal(user: CachedUser): UserPrincipal {
  return {
    kind: "user",
    id: user.id,
    name: user.name,
    email: user.email,
    nik: user.nik,
    roleId: user.roleId,
    roleName: user.roleName,
    scope: user.scope,
    roles: user.roles,
    mustChangePassword: user.mustChangePassword,
  };
}

/**
 * The same, widened for the macros: their resolve answers a person or a
 * device, and inference needs the union to keep `principal.kind` narrowable.
 */
export const toPrincipal = (user: CachedUser): SessionPrincipal =>
  toUserPrincipal(user);

/**
 * The account a user session speaks for, acting as the session's role — or
 * null when it must be refused: the account is gone or switched off, or it no
 * longer holds the role the session acts as. All three take effect on the
 * next request rather than at expiry.
 */
export async function sessionUser(
  sessionId: string,
  record: SessionRecord
): Promise<CachedUser | null> {
  const user = await loadUser(record.subjectId);
  if (!user || !user.active) return null;
  const acting = actingAs(user, record.roleId);
  // A session acting as a role taken away is over, not merely refused: drop
  // it, or it lingers in Redis until its TTL — logout itself would 401 on it.
  if (!acting) await deleteSession(sessionId);
  return acting;
}

/**
 * Resolves whichever session is presented, without checking permissions.
 * Used by logout, session, and change-password — the three routes that must
 * stay reachable while `mustChangePassword` holds.
 */
export const requireSession = new Elysia({ name: "auth/session" }).macro({
  // The resolve is returned unconditionally, and `enabled` is honoured inside
  // it. Short-circuiting the macro itself — `if (!enabled) return` — makes it
  // infer as `undefined | { resolve }`, and the injected properties then vanish
  // from every handler's context.
  session(enabled: boolean) {
    return {
      introspect: marksSession,
      async resolve({ cookie, headers, status }) {
        if (!enabled) return status(401, unauthorized);
        const ids = presentedIds({ cookie, headers } as SessionSource);

        if (ids.user) {
          const record = await resolveSession(ids.user);
          if (record?.kind === "user") {
            const user = await sessionUser(ids.user, record);
            if (!user) return status(401, unauthorized);
            return {
              sessionId: ids.user,
              principal: toPrincipal(user),
            };
          }
        }

        if (ids.device) {
          const record = await resolveSession(ids.device);
          if (record?.kind === "device") {
            const device = await loadDevice(record.subjectId);
            if (!device || !device.active) return status(401, unauthorized);
            return {
              sessionId: ids.device,
              principal: {
                kind: "device" as const,
                id: device.id,
                name: device.name,
                deviceKind: device.kind,
              },
            };
          }
        }

        return status(401, unauthorized);
      },
    };
  },
});

/**
 * A person asking about themselves (`/me`, the mobile app).
 *
 * No menu: these routes answer only about the caller's own NIK, so there is
 * no grant that could widen them, and an operator whose role an administrator
 * trimmed still sees their own seat. Everything else the permission gate
 * holds still holds: a person, not a screen, and not before the issued
 * password has been changed.
 */
export const requireSelf = new Elysia({ name: "auth/self" }).macro({
  self(enabled: boolean) {
    return {
      introspect: marksSession,
      async resolve({ cookie, headers, status }) {
        if (!enabled) return status(401, unauthorized);
        const ids = presentedIds({ cookie, headers } as SessionSource);

        if (ids.user) {
          const record = await resolveSession(ids.user);
          if (record?.kind === "user") {
            const user = await sessionUser(ids.user, record);
            if (!user) return status(401, unauthorized);
            if (user.mustChangePassword)
              return status(403, {
                code: PASSWORD_CHANGE_REQUIRED,
                message: "Ganti password sebelum melanjutkan",
              });
            return { sessionId: ids.user, principal: toPrincipal(user) };
          }
        }

        // A paired screen has a session but no self to ask about.
        if (ids.device && (await resolveSession(ids.device))?.kind === "device")
          return status(403, forbidden);

        return status(401, unauthorized);
      },
    };
  },
});

/**
 * The permission gate. 401 without a session, 403 without the grant — never the
 * other way round, so an unauthenticated caller is told to log in rather than
 * that it lacks a permission it might well hold.
 */
export const requireAuth = new Elysia({ name: "auth/macro" }).macro({
  auth(options: AuthOptions) {
    return {
      introspect: marksSession,
      async resolve({ cookie, headers, params, request, status }) {
        const ids = presentedIds({ cookie, headers } as SessionSource);
        const mutating = !READ_METHODS.has(request.method);

        if (ids.user) {
          const record = await resolveSession(ids.user);
          if (record?.kind === "user") {
            const user = await sessionUser(ids.user, record);
            if (!user) return status(401, unauthorized);

            // Authenticates fine, refused everywhere but logout / session /
            // change-password — which do not carry this macro.
            if (user.mustChangePassword)
              return status(403, {
                code: PASSWORD_CHANGE_REQUIRED,
                message: "Ganti password sebelum melanjutkan",
              });

            const permissions = await loadPermissions(user.roleId);
            if (!granted(permissions, options, params))
              return status(403, forbidden);

            return { principal: toPrincipal(user), permissions };
          }
        }

        if (ids.device) {
          const record = await resolveSession(ids.device);
          if (record?.kind === "device") {
            const device = await loadDevice(record.subjectId);
            if (!device || !device.active) return status(401, unauthorized);
            // A device is read-only and confined to display routes: refused on
            // anything not marked, and on any write regardless of path.
            if (!options.allowDevice || mutating) return status(403, forbidden);
            return {
              principal: {
                kind: "device" as const,
                id: device.id,
                name: device.name,
                deviceKind: device.kind,
              },
              permissions: {},
            };
          }
        }

        return status(401, unauthorized);
      },
    };
  },
});
