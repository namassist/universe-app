import { REGISTER_PATH } from "@/lib/employees-form-rules";

/**
 * The add form's hand-off when the employee was saved but the photo upload
 * failed. The admin is moved to the saved employee's edit page, and the staged
 * file travels with them in this module's memory: a `File` cannot ride a URL.
 * A refresh empties it, which is why the banner has a second, choose-again text.
 */

let staged: { nik: string; file: File } | null = null;

export function stashPhoto(nik: string, file: File): void {
  staged = { nik, file };
}

/** The photo staged for this employee, if the page was reached without a reload. */
export function stagedPhotoFor(nik: string): File | null {
  return staged?.nik === nik ? staged.file : null;
}

export function clearStagedPhoto(): void {
  staged = null;
}

/** The query value that marks an edit page as reached by a failed upload. */
const PHOTO_FAILED = "failed";

/** Where an add goes when the photo failed: the saved employee's edit page. */
export function photoFailedHref(nik: string, returnTo: string): string {
  return `${REGISTER_PATH}/${encodeURIComponent(nik)}/edit?returnTo=${encodeURIComponent(returnTo)}&photo=${PHOTO_FAILED}`;
}

export function isPhotoFailed(raw: unknown): boolean {
  return raw === PHOTO_FAILED;
}
