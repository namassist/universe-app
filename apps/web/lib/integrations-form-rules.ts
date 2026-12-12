import { isIntegrationScope, type IntegrationScope } from "@universe/contracts";

import {
  apiFieldErrorsFor,
  firstInvalidFieldIn,
  safeReturnPath,
  type FormDeclaration,
  type FormError,
} from "@/lib/form-rules";
import type { Dict } from "@/lib/i18n";
import { INTEGRATIONS_PATH } from "@/lib/integrations-url-state";
import {
  defaultValidity,
  validityBody,
  validityProblem,
  type ValidityInput,
} from "@/components/menus/integration-validity";

/**
 * The add integration client form's decision logic (ADR-0015), kept pure so
 * the component only wires it up: which fields exist and in what order, what
 * is missing, where an API refusal belongs, and the body that is sent.
 */

/** The fields the form can mark, in on-screen order. */
export const FIELD_ORDER = [
  "name",
  "scopes",
  "allowedIps",
  "validFrom",
  "validUntil",
] as const;

export type FieldKey = (typeof FIELD_ORDER)[number];

/** Everything the form holds. `ips` is the text box as typed. */
export type IntegrationFormValues = {
  name: string;
  scopes: IntegrationScope[];
  ips: string;
  validity: ValidityInput;
};

/** The blank form: no access ticked, valid from today for a year. */
export const emptyIntegrationForm = (today: string): IntegrationFormValues => ({
  name: "",
  scopes: [],
  ips: "",
  validity: defaultValidity(today),
});

/**
 * What is wrong with one field: a required marker, a taken name, the API's own
 * words, or a date problem the screen words from its dictionary.
 */
export type FieldError =
  "required" | "taken" | { message: string } | { problem: keyof Dict };

export type FieldErrors = Partial<Record<FieldKey, FieldError>>;

/** The record's fields the edit form opens on. */
export type ClientRecord = {
  name: string;
  scopes: string[];
  allowedIps: string[];
  validFrom: string;
  validUntil: string | null;
};

/** The edit form, opened on a stored client. */
export const formFromClient = (
  client: ClientRecord
): IntegrationFormValues => ({
  name: client.name,
  scopes: client.scopes.filter(isIntegrationScope),
  ips: client.allowedIps.join(", "),
  validity: {
    validFrom: client.validFrom,
    validUntil: client.validUntil ?? "",
    noEnd: client.validUntil === null,
  },
});

/**
 * The name and at least one access are required. The dates follow the existing
 * validity rules: a problem lands on the end, except a missing start.
 *
 * Editing passes the values the form opened on (`initial`): as in the API, an
 * end already past is held against the client only when the end is changed, so
 * an expired client can be renamed.
 */
export function validateFields(
  values: IntegrationFormValues,
  today: string,
  initial?: IntegrationFormValues
): FieldErrors {
  const errors: FieldErrors = {};
  if (!values.name.trim()) errors.name = "required";
  if (values.scopes.length === 0) errors.scopes = "required";
  const endKept = initial !== undefined && endOf(values) === endOf(initial);
  // An empty `today` is before every date: the past-end rule cannot fire.
  const problem = validityProblem(values.validity, endKept ? "" : today);
  if (problem)
    errors[problem === "igvNoStart" ? "validFrom" : "validUntil"] = { problem };
  return errors;
}

/** The end as the API would store it: a date, or null for no end. */
const endOf = (values: IntegrationFormValues) =>
  validityBody(values.validity).validUntil;

/** What the integration form declares for the shared form rules. */
const INTEGRATION_FORM: FormDeclaration<FieldKey> = {
  order: FIELD_ORDER,
  // The API names its body fields as the form does.
  apiFields: Object.fromEntries(FIELD_ORDER.map((key) => [key, key])) as Record<
    string,
    FieldKey
  >,
  conflicts: { name_taken: "name" },
  refusals: {
    invalid_name: "name",
    invalid_ip: "allowedIps",
    invalid_date: "validFrom",
    invalid_range: "validUntil",
    already_ended: "validUntil",
  },
};

export type { FormError };

/** Sorts an API refusal into the form's field errors (see the core). */
export function apiFieldErrors(error: unknown): {
  fieldErrors: FieldErrors;
  formError: FormError | null;
} {
  return apiFieldErrorsFor(INTEGRATION_FORM, error);
}

/** The first field with an error, in on-screen order. */
export function firstInvalidField(
  errors: FieldErrors,
  focusable: (key: FieldKey) => boolean = () => true
): FieldKey | null {
  return firstInvalidFieldIn(FIELD_ORDER, errors, focusable);
}

/** "a, b  c" → ["a", "b", "c"]: commas or spaces, whichever was typed. */
export const splitIps = (raw: string) =>
  raw
    .split(/[\s,]+/)
    .map((ip) => ip.trim())
    .filter(Boolean);

/** The create request's body. */
export const createBody = (values: IntegrationFormValues) => ({
  name: values.name.trim(),
  scopes: values.scopes,
  allowedIps: splitIps(values.ips),
  ...validityBody(values.validity),
});

const sameSet = (a: readonly string[], b: readonly string[]) =>
  new Set(a).size === new Set(b).size && a.every((value) => b.includes(value));

/**
 * The edit request's body: only the fields that differ from what the form
 * opened on, so an expired client's name can change without its dates being
 * sent (and judged). Addresses and access count as the same when they hold the
 * same entries, in any order.
 */
export function editBody(
  initial: IntegrationFormValues,
  values: IntegrationFormValues
) {
  const body: Partial<ReturnType<typeof createBody>> = {};
  const name = values.name.trim();
  if (name !== initial.name.trim()) body.name = name;
  if (!sameSet(values.scopes, initial.scopes)) body.scopes = values.scopes;
  const ips = splitIps(values.ips);
  if (!sameSet(ips, splitIps(initial.ips))) body.allowedIps = ips;
  const was = validityBody(initial.validity);
  const now = validityBody(values.validity);
  if (now.validFrom !== was.validFrom) body.validFrom = now.validFrom;
  if (now.validUntil !== was.validUntil) body.validUntil = now.validUntil;
  return body;
}

/** The list address a save or Cancel may return to, or the bare list. */
export const safeReturnTo = (raw: unknown) =>
  safeReturnPath(INTEGRATIONS_PATH, raw);

/** The add page's address, carrying the list view the admin is leaving. */
export const addIntegrationHref = (listUrl: string) =>
  `${INTEGRATIONS_PATH}/new?returnTo=${encodeURIComponent(listUrl)}`;

/** The edit page's address, carrying the list view the admin is leaving. */
export const editIntegrationHref = (id: string, listUrl: string) =>
  `${INTEGRATIONS_PATH}/${id}/edit?returnTo=${encodeURIComponent(listUrl)}`;
