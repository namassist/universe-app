import type { IntegrationScope } from "@universe/contracts";
import {
  BadRequestError,
  NotFoundError,
  UnprocessableEntityError,
} from "@errors";
import { logger } from "@logger";
import {
  IntegrationClientRepository,
  type IntegrationClientUpdate,
} from "@repositories";
import type {
  DatatableType,
  IntegrationClientChange,
  IntegrationClientDetail,
  PaginationResponse,
} from "@types";
import { localDate, mintToken, normalizeIp } from "@utils";

import { db, isUniqueViolation } from "../../../db/index";

/** The unique index that holds a name once among the clients not revoked. */
const LIVE_NAME_INDEX = "integration_clients_live_name_idx";

/** A client, and the token that is shown with it this once. */
export type ClientWithToken = IntegrationClientDetail & { token: string };

/** Whoever made a change, as the log names them. */
type Actor = { id: string; name: string };

function clientNotFound(): NotFoundError {
  return new NotFoundError(
    "integration_client_not_found",
    "Klien tidak ditemukan"
  );
}

function nameTaken(): UnprocessableEntityError {
  const message = "Nama ini sudah dipakai klien yang masih aktif";
  return new UnprocessableEntityError("name_taken", message, [
    { field: "name", message },
  ]);
}

function alreadyRevoked(): UnprocessableEntityError {
  const message = "Token ini sudah dicabut";
  return new UnprocessableEntityError("already_revoked", message, [
    { field: "id", message },
  ]);
}

function invalidName(): BadRequestError {
  const message = "Nama klien wajib diisi";
  return new BadRequestError("invalid_name", message, [
    { field: "name", message },
  ]);
}

function invalidIp(entry: string): BadRequestError {
  const message = `"${entry}" bukan alamat IP`;
  return new BadRequestError("invalid_ip", message, [
    { field: "allowedIps", message },
  ]);
}

/** `2026-02-31` matches the date pattern; only a round trip says it is no day. */
const isRealDate = (value: string) =>
  !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
  new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/**
 * Refuses a range that cannot be saved. An end already behind today would
 * issue a token that is dead on arrival, which is a mistake, not a choice: a
 * token meant to stop now is revoked. An edit judges the end against today
 * only when it sends one (`endSent`), so an expired client can be renamed
 * without its past end being held against it.
 */
function refuseRange(
  validFrom: string,
  validUntil: string | null,
  endSent = true
): void {
  if (!isRealDate(validFrom) || (validUntil && !isRealDate(validUntil))) {
    // Which date is no day, so the form can mark the right one.
    const field = isRealDate(validFrom) ? "validUntil" : "validFrom";
    const message = "Tanggal tidak valid";
    throw new BadRequestError("invalid_date", message, [{ field, message }]);
  }
  if (validUntil && validUntil < validFrom) {
    const message = "Tanggal akhir tidak boleh sebelum tanggal mulai";
    throw new BadRequestError("invalid_range", message, [
      { field: "validUntil", message },
    ]);
  }
  if (endSent && validUntil && validUntil < localDate(new Date())) {
    const message =
      "Tanggal akhir sudah lewat — cabut token kalau ingin dihentikan";
    throw new UnprocessableEntityError("already_ended", message, [
      { field: "validUntil", message },
    ]);
  }
}

/**
 * Every entry an address, kept in the one spelling the token check compares
 * against (`normalizeIp`), without repeats. The first entry that is not an
 * address is refused.
 */
function cleanIps(raw: string[]): string[] {
  const ips: string[] = [];
  for (const entry of raw.map((ip) => ip.trim()).filter(Boolean)) {
    const ip = normalizeIp(entry);
    if (!ip) throw invalidIp(entry);
    if (!ips.includes(ip)) ips.push(ip);
  }
  return ips;
}

/** A name, trimmed; a blank one is refused. */
function cleanName(raw: string): string {
  const name = raw.trim();
  if (!name) throw invalidName();
  return name;
}

/** A write of the token's client is judged by its detail, as the answer reads it. */
async function detailOf(id: string): Promise<IntegrationClientDetail> {
  const client = await IntegrationClientRepository().getDetail(id);
  // Written a moment ago in the same request: a miss is not a refusal.
  if (!client) throw new Error("integration client vanished after its write");
  return client;
}

/** The business rules of the Integrasi API admin: registering and managing tokens. */
export const ClientService = {
  findAll: async (
    queryParam: DatatableType
  ): Promise<PaginationResponse<IntegrationClientDetail>> => {
    return await IntegrationClientRepository().findAll(
      queryParam,
      localDate(new Date())
    );
  },

  findOne: async (id: string): Promise<IntegrationClientDetail> => {
    const client = await IntegrationClientRepository().getDetail(id);
    if (!client) throw clientNotFound();

    return client;
  },

  create: async (
    data: {
      name: string;
      scopes: IntegrationScope[];
      allowedIps?: string[];
      validFrom?: string;
      validUntil?: string | null;
    },
    actorId: string
  ): Promise<ClientWithToken> => {
    const name = cleanName(data.name);
    const allowedIps = cleanIps(data.allowedIps ?? []);
    const validFrom = data.validFrom ?? localDate(new Date());
    const validUntil = data.validUntil ?? null;
    refuseRange(validFrom, validUntil);

    if (await IntegrationClientRepository().findLiveByName(name))
      throw nameTaken();

    const minted = mintToken();
    try {
      const created = await IntegrationClientRepository().create({
        name,
        tokenHash: minted.hash,
        tokenPrefix: minted.prefix,
        scopes: [...new Set(data.scopes)],
        allowedIps,
        validFrom,
        validUntil,
        createdBy: actorId,
      });
      return { ...(await detailOf(created.id)), token: minted.token };
    } catch (error) {
      // Two creates can both pass the lookup; the index refuses the second.
      if (isUniqueViolation(error, LIVE_NAME_INDEX)) throw nameTaken();
      throw error;
    }
  },

  update: async (
    id: string,
    data: {
      name?: string;
      scopes?: IntegrationScope[];
      allowedIps?: string[];
      validFrom?: string;
      validUntil?: string | null;
    },
    actor: Actor
  ): Promise<void> => {
    let edited: { changes: IntegrationClientChange[]; name: string };
    try {
      // One transaction with the row locked, so the old values that are logged
      // are the ones that were really replaced.
      edited = await db.transaction(async (tx) => {
        const repository = IntegrationClientRepository();
        const current = await repository.lockById(id, tx);
        if (!current) throw clientNotFound();
        if (current.revokedAt) throw alreadyRevoked();

        const changes: IntegrationClientUpdate = {};
        if (data.name !== undefined) {
          changes.name = cleanName(data.name);
        }
        if (data.scopes !== undefined)
          changes.scopes = [...new Set(data.scopes)];
        if (data.allowedIps !== undefined)
          changes.allowedIps = cleanIps(data.allowedIps);

        // The dates are judged only when one is sent, and the range as it will
        // stand: a start sent alone still has to fall before the end kept.
        if (data.validFrom !== undefined || data.validUntil !== undefined) {
          const validFrom = data.validFrom ?? current.validFrom;
          const validUntil =
            data.validUntil !== undefined
              ? data.validUntil
              : current.validUntil;
          refuseRange(validFrom, validUntil, data.validUntil !== undefined);
          changes.validFrom = validFrom;
          changes.validUntil = validUntil;
        }

        // After the input is judged, so a bad address or date is its own 400
        // whatever the name; the unique index still refuses a late taker.
        if (
          changes.name !== undefined &&
          (await repository.findLiveByName(changes.name, id, tx))
        )
          throw nameTaken();

        const made = (await repository.update(id, changes, tx)) ?? [];
        return { changes: made, name: changes.name ?? current.name };
      });
    } catch (error) {
      // As in create: the index refuses a name taken after the lookup.
      if (data.name !== undefined && isUniqueViolation(error, LIVE_NAME_INDEX))
        throw nameTaken();
      throw error;
    }

    // One line per edit that changed something; the token is not in anything
    // this reads.
    if (edited.changes.length)
      logger.info(
        {
          clientId: id,
          clientName: edited.name,
          actorId: actor.id,
          actorName: actor.name,
          changes: edited.changes,
        },
        "integration client edited"
      );
  },

  rotate: async (
    id: string,
    data: { validFrom: string; validUntil: string | null }
  ): Promise<ClientWithToken> => {
    // The dates first, as ever: a bad range is its own refusal whoever the
    // client is.
    refuseRange(data.validFrom, data.validUntil);
    const client = await IntegrationClientRepository().findById(id);
    if (!client) throw clientNotFound();
    if (client.revokedAt) throw alreadyRevoked();

    const minted = mintToken();
    // Conditional on the client still being live: revoked a moment ago is
    // refused as it would have been a moment earlier.
    const rotated = await IntegrationClientRepository().rotate(id, {
      tokenHash: minted.hash,
      tokenPrefix: minted.prefix,
      validFrom: data.validFrom,
      validUntil: data.validUntil,
    });
    if (!rotated) throw alreadyRevoked();

    return { ...(await detailOf(id)), token: minted.token };
  },

  revoke: async (id: string, actorId: string): Promise<void> => {
    const client = await IntegrationClientRepository().findById(id);
    if (!client) throw clientNotFound();
    if (client.revokedAt) throw alreadyRevoked();

    // Conditional, so two admins revoking at once cannot both succeed.
    if (!(await IntegrationClientRepository().revoke(id, actorId)))
      throw alreadyRevoked();
  },
};
