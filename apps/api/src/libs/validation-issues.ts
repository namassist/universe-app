/**
 * The body of a 422 `validation_failed`, flattened from the validator's error.
 * `error.message` is a giant TypeBox dump no client can use; the issues name
 * each field at fault so a form can mark the right input.
 */
import type { FieldError } from "@errors";

export type ValidationIssue = FieldError;

type Failure = {
  all: readonly {
    path?: string;
    summary?: string;
    message: string;
  }[];
};

export function validationIssues(
  error: Failure,
  /**
   * Name a failed list entry by its list (`unitIds/0` becomes `unitIds`), for
   * a route whose form has one control for the whole list. Entries of one
   * list that fail together are named once.
   */
  options: { byTopField?: boolean } = {}
): ValidationIssue[] {
  const issues = error.all.flatMap((issue) => {
    if (!("path" in issue) || typeof issue.path !== "string") return [];
    const path = issue.path.replace(/^\//, "");
    return [
      {
        field: options.byTopField ? path.split("/")[0]! : path,
        message: issue.summary ?? issue.message,
      },
    ];
  });
  if (!options.byTopField) return issues;
  const seen = new Set<string>();
  return issues.filter((i) => {
    if (seen.has(i.field)) return false;
    seen.add(i.field);
    return true;
  });
}
