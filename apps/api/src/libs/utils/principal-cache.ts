/**
 * The cached answers to "who is calling and what may they do": an account, a
 * wall's device and a role's permissions, in Redis (design D3).
 *
 * Resolving a request must not cost two Postgres queries, but caching
 * permissions is only safe if every write path drops the affected key. So this
 * file owns the keys: the loaders (`modules/auth/principal.ts`) and every write
 * that drops an entry spell them the same way. The short backstop TTL makes a
 * missed DEL heal itself rather than persist.
 */

import { redis } from "../redis";

/** Backstop only. Correctness comes from the explicit DELs, not from expiry. */
const CACHE_TTL_SECONDS = 300;

/* `v2` since multi-role accounts: an entry cached by the previous build has no
   `roles`, and reading one would hand a request an account with no roles at
   all. A new key simply misses, and the old entries age out on the backstop. */
export const userCacheKey = (id: string): string => `princ:user:v2:${id}`;
export const deviceCacheKey = (id: string): string => `princ:device:${id}`;
export const permissionsCacheKey = (roleId: string): string =>
  `perms:${roleId}`;

/** The cached value, or what `load` answers, cached. A null is never cached. */
export async function cachedOr<T>(
  key: string,
  load: () => Promise<T | null>
): Promise<T | null> {
  const hit = await redis.get(key);
  if (hit) {
    try {
      return JSON.parse(hit) as T;
    } catch {
      await redis.del(key);
    }
  }
  const value = await load();
  if (value === null) return null;
  await redis.set(key, JSON.stringify(value), "EX", CACHE_TTL_SECONDS);
  return value;
}

export const invalidateUser = (id: string): Promise<number> =>
  redis.del(userCacheKey(id));

export const invalidateDevice = (id: string): Promise<number> =>
  redis.del(deviceCacheKey(id));

export const invalidatePermissions = (roleId: string): Promise<number> =>
  redis.del(permissionsCacheKey(roleId));
