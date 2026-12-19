/**
 * The integration API's rules: who a token is, what it may read, and the
 * register's records as another service is shown them.
 *
 * What goes out is chosen field by field rather than passed through: a service
 * asked for name, NIK, organisation, skills, photo and join date, so the mess,
 * phone, emergency contact, medical notes, blood type and the SIMPER card's
 * number do not leave. Adding a field is a decision, made here and in
 * `EmployeeRepository`'s register reads.
 *
 * The shape is this API's own contract, not the table's. The register's
 * columns can move without a service noticing, and the service's sync can be
 * written once.
 *
 * Order of refusal: no, unknown or revoked token, or one outside its dates →
 * 401 (the dates with their own codes); a live token without the scope, or
 * from an address it is not allowed → 403; over its budget → 429. Identity
 * before permission, as everywhere else.
 *
 * Every read and every refusal is a line in the log: the client's name, the
 * method, the path and the address, never the token and never the query
 * string, so a token that leaks and starts pulling the register shows up as
 * someone else's traffic under that name (security review, 2026-10-09).
 *
 * If Redis is down the budget cannot be read and the request fails with a
 * 500: closed, deliberately, rather than serving without a limit.
 */

import { createHash } from "node:crypto";
import { API_VERSION, type IntegrationScope } from "@universe/contracts";
import {
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  UnauthorizedError,
} from "@errors";
import { logger } from "@logger";
import { EmployeeRepository, IntegrationClientRepository } from "@repositories";
import type { EmployeeRegisterEntry } from "@types";
import { hashToken, ipAllowed, localDate, presentedToken } from "@utils";
import type { Static } from "elysia";

import { env } from "../../../env";
import { stillFresh } from "../../../libs/http-cache";
import { redis } from "../../../libs/redis";
import { photoMimeType, photoPath } from "../../../libs/storage";
import {
  DEFAULT_LIMIT,
  type IntegrationEmployeePageSchema,
  type IntegrationEmployeeQuerySchema,
  type IntegrationEmployeeSchema,
} from "./schema";

export type IntegrationEmployee = Static<typeof IntegrationEmployeeSchema>;
export type IntegrationEmployeePage = Static<
  typeof IntegrationEmployeePageSchema
>;
export type IntegrationEmployeeQuery = Static<
  typeof IntegrationEmployeeQuerySchema
>;

/** Who is calling, as far as the log may say it: never the token or the query. */
type IntegrationCaller = {
  method: string;
  /** The pathname only: a query string is the caller's, and the log is ours. */
  path: string;
  ip: string | null;
};

type IntegrationPrincipal = {
  kind: "integration";
  id: string;
  name: string;
};

/** What a photo request is answered with. */
export type IntegrationPhoto =
  | { notModified: true; etag: string }
  | { notModified: false; etag: string; file: Blob; contentType: string };

const WINDOW_SECONDS = 60;

const unauthenticated = () =>
  new UnauthorizedError("unauthenticated", "Token integrasi tidak valid");
const tokenExpired = () =>
  new UnauthorizedError(
    "token_expired",
    "Token integrasi sudah kedaluwarsa — minta admin memperpanjang"
  );
const tokenNotYetValid = () =>
  new UnauthorizedError(
    "token_not_yet_valid",
    "Token integrasi belum berlaku — tanggal mulainya belum tiba"
  );
const missingScope = () =>
  new ForbiddenError("forbidden", "Token ini tidak diberi akses ke data ini");
const wrongAddress = () =>
  new ForbiddenError(
    "ip_not_allowed",
    "Alamat ini tidak diizinkan memakai token ini"
  );
const rateLimited = (retryAfterSeconds: number) =>
  new RateLimitError(
    "rate_limited",
    "Terlalu banyak permintaan — coba lagi sebentar",
    retryAfterSeconds
  );
/** The generic code is kept: the service that reads it is not deployed with us. */
const employeeNotFound = () =>
  new NotFoundError("not_found", "Karyawan tidak ditemukan");

/**
 * Logs a refusal and hands it back to be thrown. `client` is the client's
 * name once the token has named one.
 */
function refused<
  Error extends UnauthorizedError | ForbiddenError | RateLimitError,
>(error: Error, caller: IntegrationCaller, client?: string): Error {
  logger.warn(
    {
      client,
      method: caller.method,
      path: caller.path,
      ip: caller.ip ?? "unknown",
      status: error.status,
      code: error.code,
    },
    "integration request refused"
  );
  return error;
}

/**
 * A fixed per-minute request budget for each integration client.
 *
 * Not a defence against a determined attacker — a token holder is trusted to
 * read — but against the honest mistake that actually happens: a sync written
 * as a tight loop, or a retry with no back-off, hammering the API the booths
 * and walls depend on during a muster. A fixed window is enough for that and
 * is one `INCR` per request.
 */
async function takeFromBudget(
  clientId: string,
  limit: number,
  now: Date = new Date()
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const seconds = Math.floor(now.getTime() / 1000);
  const key = `integration:rate:${clientId}:${Math.floor(seconds / WINDOW_SECONDS)}`;

  const results = await redis
    .multi()
    .incr(key)
    // Twice the window, so a key outlives its minute however the clock drifts.
    .expire(key, WINDOW_SECONDS * 2)
    .exec();
  const count = Number(results?.[0]?.[1] ?? 0);

  return {
    allowed: count <= limit,
    retryAfterSeconds: WINDOW_SECONDS - (seconds % WINDOW_SECONDS),
  };
}

/**
 * A stored photo's name is a fresh UUID per upload (`storedPhotoName`), so it
 * already changes exactly when the photo does. Hashed rather than handed out,
 * so the storage layout stays ours.
 */
const photoVersion = (fileName: string): string =>
  createHash("sha256").update(fileName).digest("hex").slice(0, 16);

const photoUrl = (nik: string): string =>
  `/${API_VERSION}/integrations/employees/${encodeURIComponent(nik)}/photo`;

function toEmployee(entry: EmployeeRegisterEntry): IntegrationEmployee {
  return {
    nik: entry.nik,
    name: entry.name,
    company: entry.company,
    department: entry.department,
    position: entry.position,
    status: entry.status,
    joinDate: entry.joinDate,
    skills: entry.skills,
    photo: entry.photoFileName
      ? {
          url: photoUrl(entry.nik),
          version: photoVersion(entry.photoFileName),
        }
      : null,
  };
}

export const IntegrationEmployeesService = {
  /**
   * Who the bearer token is, and whether it may read `scope` from here, now.
   * Throws the refusal in the order above; on success takes one from the
   * client's budget, logs the read and stamps the client's last use.
   */
  authenticate: async (
    authorization: string | undefined,
    scope: IntegrationScope,
    caller: IntegrationCaller
  ): Promise<IntegrationPrincipal> => {
    const token = presentedToken(authorization);
    if (!token) throw refused(unauthenticated(), caller);

    const client = await IntegrationClientRepository().findLiveByTokenHash(
      hashToken(token)
    );
    if (!client) throw refused(unauthenticated(), caller);

    /* Site dates, both ends inclusive, as the muster's schedule reads the
       day (`localDate`). Their own codes, unlike an unknown token: the
       service's operators can tell "ask for an extension" or "not yet"
       from "this token was never ours". `YYYY-MM-DD` compares as text. */
    const today = localDate(new Date());
    if (today < client.validFrom)
      throw refused(tokenNotYetValid(), caller, client.name);
    if (client.validUntil && today > client.validUntil)
      throw refused(tokenExpired(), caller, client.name);

    if (!client.scopes.includes(scope))
      throw refused(missingScope(), caller, client.name);
    if (!ipAllowed(caller.ip, client.allowedIps))
      throw refused(wrongAddress(), caller, client.name);

    const budget = await takeFromBudget(
      client.id,
      env.INTEGRATION_RATE_PER_MINUTE
    );
    if (!budget.allowed)
      throw refused(rateLimited(budget.retryAfterSeconds), caller, client.name);

    logger.info(
      {
        client: client.name,
        method: caller.method,
        path: caller.path,
        ip: caller.ip ?? "unknown",
      },
      "integration request"
    );
    // Detached: `last_used_at` is for the screen, and a failure here must not
    // fail the read.
    void IntegrationClientRepository()
      .touchLastUsed(client.id)
      .catch((error: unknown) =>
        logger.error(
          { client: client.name, err: error },
          "could not stamp the last use of an integration client"
        )
      );
    return { kind: "integration", id: client.id, name: client.name };
  },

  /** The client's request budget for the minute `now` falls in. */
  takeFromBudget,

  /** A page of the register by NIK, with the total of the set it is cut from. */
  findAll: async (
    query: IntegrationEmployeeQuery
  ): Promise<IntegrationEmployeePage> => {
    const page = query.page ?? 1;
    const limit = query.limit ?? DEFAULT_LIMIT;
    const { rows, total } = await EmployeeRepository().findRegisterPage({
      page,
      limit,
      status: query.status,
      q: query.q,
    });
    return { data: rows.map(toEmployee), page, limit, total };
  },

  /** One person by NIK. */
  findOne: async (nik: string): Promise<IntegrationEmployee> => {
    const entry = await EmployeeRepository().findRegisterByNik(nik);
    if (!entry) throw employeeNotFound();
    return toEmployee(entry);
  },

  /**
   * A person's photo, or the word that the caller's copy is still current.
   * The ETag is the version the record carries, so a sync that remembers it
   * re-fetches a photo only when it changed, and the conditional request costs
   * no read of the file at all.
   */
  findPhoto: async (
    nik: string,
    ifNoneMatch: string | undefined
  ): Promise<IntegrationPhoto> => {
    const fileName = await EmployeeRepository().findPhotoFileName(nik);
    if (!fileName) throw employeeNotFound();

    const etag = `"${photoVersion(fileName)}"`;
    if (stillFresh(ifNoneMatch, etag)) return { notModified: true, etag };

    const file = Bun.file(photoPath(fileName));
    if (!(await file.exists())) throw employeeNotFound();
    return {
      notModified: false,
      etag,
      file,
      contentType: photoMimeType(fileName),
    };
  },
};
