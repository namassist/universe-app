/**
 * The create/edit form behaviour rules that do not depend on a form's own
 * validation (ADR-0015), kept pure so any form can use them: mapping an API
 * refusal to fields, the first invalid field, and the safe return address. A
 * form supplies only its declaration: its fields in on-screen order, how the
 * API names them, and which 409 codes land on which field.
 */

/** What a form declares for the core. `K` is the form's field key. */
export type FormDeclaration<K extends string> = {
  /** The fields the form can mark, in on-screen order. */
  order: readonly K[];
  /** The body's field names, as the API reports them, to the form's fields. */
  apiFields: Record<string, K>;
  /** 409 error codes to the field they name. */
  conflicts: Record<string, K>;
  /**
   * 422 error codes of a route's own (not `validation_failed`) to the field
   * they name; the field then shows the API's own words. A body that names its
   * own `field` (an API body field the form has) overrides the mapped one.
   */
  refusals?: Record<string, K>;
};

/** An error that belongs to no field; `message` is the API's, when it gave one. */
export type FormError = { message: string | null };

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;

/**
 * The fields a refusal's body names. The list is `errors` in the API's error
 * envelope, and `issues` on a route that still answers in the older shape
 * (#247 moves those).
 */
export function fieldIssuesOf(body: unknown): readonly unknown[] {
  const value = asRecord(body);
  const list = value?.errors ?? value?.issues;
  return Array.isArray(list) ? list : [];
}

/**
 * Sorts an API refusal (an Eden error: `{ status, value }`) or a thrown error
 * into field errors and a form-level error.
 *
 * - 422 `validation_failed`: each field it names that the form renders lands on
 *   that field; any issue it does not render makes the form-level error.
 * - 409 with a code the form maps: that field is `"taken"`.
 * - 422 with a route's own code the form maps (`refusals`): that field (or the
 *   one the body's `field` names), with the API's message.
 * - Anything else (403, 5xx, an unmapped 409, a request that never arrived):
 *   form-level.
 */
export function apiFieldErrorsFor<K extends string>(
  form: Pick<FormDeclaration<K>, "apiFields" | "conflicts" | "refusals">,
  error: unknown
): {
  fieldErrors: Partial<Record<K, "taken" | { message: string }>>;
  formError: FormError | null;
} {
  const e = asRecord(error);
  const value = asRecord(e?.value);
  // Only an API body (it carries a `code`) has a message worth showing; the
  // client library wraps a failed fetch as an error whose text is the browser's
  // own ("Failed to fetch"), which the component replaces with its own.
  const message =
    typeof value?.code === "string" && typeof value.message === "string"
      ? value.message
      : null;

  if (e?.status === 409 && typeof value?.code === "string") {
    const field = Object.hasOwn(form.conflicts, value.code)
      ? form.conflicts[value.code]
      : undefined;
    if (field)
      return { fieldErrors: { [field]: "taken" } as never, formError: null };
  }

  if (e?.status === 422 && value?.code === "validation_failed") {
    const fieldErrors: Partial<Record<K, { message: string }>> = {};
    let unmapped = false;
    const issues = fieldIssuesOf(value);
    for (const raw of issues) {
      const issue = asRecord(raw);
      const field =
        typeof issue?.field === "string" &&
        Object.hasOwn(form.apiFields, issue.field)
          ? form.apiFields[issue.field]
          : undefined;
      if (field && typeof issue?.message === "string")
        fieldErrors[field] ??= { message: issue.message };
      else unmapped = true;
    }
    // An empty issue list says nothing about any field, so it is form-level too.
    return {
      fieldErrors,
      formError: unmapped || issues.length === 0 ? { message } : null,
    };
  }

  if (e?.status === 422 && typeof value?.code === "string" && message) {
    const mapped =
      form.refusals && Object.hasOwn(form.refusals, value.code)
        ? form.refusals[value.code]
        : undefined;
    // A refusal may say which field it is about (`field`): that one wins when
    // the form has it.
    const named =
      typeof value.field === "string" &&
      Object.hasOwn(form.apiFields, value.field)
        ? form.apiFields[value.field]
        : undefined;
    const field = mapped && (named ?? mapped);
    if (field)
      return {
        fieldErrors: { [field]: { message } } as never,
        formError: null,
      };
  }

  return { fieldErrors: {}, formError: { message } };
}

/**
 * The first field with an error, in the form's declared order. `focusable`
 * narrows it to the fields that can take focus: a disabled control ignores
 * `focus()`.
 */
export function firstInvalidFieldIn<K extends string>(
  order: readonly K[],
  errors: Partial<Record<K, unknown>>,
  focusable: (key: K) => boolean = () => true
): K | null {
  return (
    order.find((key) => errors[key] !== undefined && focusable(key)) ?? null
  );
}

/**
 * The list address a form may return to, or the bare list path.
 *
 * `returnTo` arrives in the URL, so it is untrusted: only a same-origin path
 * that is exactly `listPath`, with at most a query string, is accepted.
 * Absolute and protocol-relative URLs, backslashes (browsers read `\` as `/`),
 * control characters, dot segments and every other path fall back, as does
 * anything that is not a single string. A fragment is dropped.
 */
export function safeReturnPath(listPath: string, raw: unknown): string {
  if (typeof raw !== "string") return listPath;

  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return listPath;
  if (!raw.startsWith(listPath)) return listPath;
  const rest = raw.slice(listPath.length);
  if (rest !== "" && rest[0] !== "?" && rest[0] !== "#") return listPath;
  const url = new URL(raw, "http://list.invalid");
  if (url.origin !== "http://list.invalid" || url.pathname !== listPath)
    return listPath;
  return `${listPath}${url.search === "?" ? "" : url.search}`;
}
