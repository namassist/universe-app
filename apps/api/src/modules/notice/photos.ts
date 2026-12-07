/**
 * The profile photo an employee sends from the phone, held until an admin has
 * checked it against the SOP (D17 in apps/api/docs/design.md).
 *
 * The official photo is `employees.photo_file_name` and nothing here writes it
 * except the approval route: every wall, the ID card and the integration API
 * read that column, so a photo that has not been verified cannot reach them.
 * What lives here is what the employee's route and the admin's routes share.
 */

import { and, desc, eq, inArray } from "drizzle-orm";

import { db, schema } from "../../db/index";
import {
  deletePhoto,
  MAX_PHOTO_BYTES,
  storedPhotoName,
} from "../../libs/storage";

const sub = schema.employeePhotoSubmissions;

/**
 * Whether the bytes begin like a JPEG, PNG or WebP. The name and declared type
 * are the client's word; this is the file's own. An HTML or SVG page called
 * `x.png` is refused here instead of being stored for the admin's browser to
 * be handed.
 */
export function looksLikeImage(head: Uint8Array): boolean {
  const at = (offset: number, ...bytes: number[]) =>
    bytes.every((byte, i) => head[offset + i] === byte);
  const jpeg = at(0, 0xff, 0xd8, 0xff);
  const png = at(0, 0x89, 0x50, 0x4e, 0x47);
  // "RIFF" ???? "WEBP"
  const webp = at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50);
  return jpeg || png || webp;
}

/**
 * Deletes a photo file whose row has already moved on. By then the decision is
 * made and the person may be waiting to hear it: a disk that refuses the
 * delete is logged and leaves a stray file, never an error that undoes the
 * answer (a retry would find nothing to decide).
 */
export async function removeQuietly(fileName: string): Promise<void> {
  try {
    await deletePhoto(fileName);
  } catch (error) {
    console.error(`[photos] could not delete ${fileName}`, error);
  }
}

export type PhotoRefusal = { code: string; message: string };

/**
 * Whether an uploaded file may be stored as a photo, and under what name.
 *
 * One check for the admin's upload and the employee's, so the two cannot
 * drift. Bun derives `File.type` from the filename extension and not from the
 * part's Content-Type, so a client cannot talk its way past this by asserting
 * a type.
 */
export async function checkPhotoFile(
  file: File
): Promise<
  { fileName: string; bytes: ArrayBuffer } | { refusal: PhotoRefusal }
> {
  if (!file.type.startsWith("image/"))
    return {
      refusal: {
        code: "unsupported_media_type",
        message: `Tipe berkas "${file.type || "tidak diketahui"}" bukan gambar`,
      },
    };
  if (file.size > MAX_PHOTO_BYTES)
    return {
      refusal: {
        code: "file_too_large",
        message: `Berkas melebihi ${MAX_PHOTO_BYTES / (1024 * 1024)} MB`,
      },
    };
  // Generated, never the client's (see `storedPhotoName`): the client's name
  // contributes at most a vetted extension.
  const fileName = storedPhotoName(file.name, file.type);
  if (!fileName)
    return {
      refusal: {
        code: "unsupported_media_type",
        message: "Foto harus .jpg, .jpeg, .png, atau .webp",
      },
    };
  // Read once: the same bytes are sniffed here and written by the caller.
  const bytes = await file.arrayBuffer();
  if (!looksLikeImage(new Uint8Array(bytes).subarray(0, 12)))
    return {
      refusal: {
        code: "unsupported_media_type",
        message: "Isi berkas bukan gambar JPEG, PNG, atau WebP",
      },
    };
  return { fileName, bytes };
}

/**
 * Records `fileName` as the employee's pending photo, replacing the one that
 * was waiting. The replaced file is deleted only after the row points at the
 * new one, so a crash in between leaves a submission that still resolves.
 */
export async function replacePending(
  employeeId: string,
  fileName: string
): Promise<void> {
  const replaced = await db.transaction(async (tx) => {
    const gone = await tx
      .delete(sub)
      .where(and(eq(sub.employeeId, employeeId), eq(sub.status, "pending")))
      .returning({ fileName: sub.fileName });
    await tx.insert(sub).values({ employeeId, fileName });
    return gone;
  });
  for (const row of replaced) await removeQuietly(row.fileName);
}

/**
 * Clears what an admin's own upload answers: the submission waiting for
 * review (moot now, so its file goes) and a refusal the person has not yet
 * replaced (the photo it refused is no longer the question). Approved rows
 * stay, as every decided one does, as the audit trail.
 */
export async function withdrawPending(employeeId: string): Promise<void> {
  const gone = await db
    .delete(sub)
    .where(
      and(
        eq(sub.employeeId, employeeId),
        inArray(sub.status, ["pending", "rejected"])
      )
    )
    .returning({ fileName: sub.fileName, status: sub.status });
  for (const row of gone)
    if (row.status === "pending") await removeQuietly(row.fileName);
}

export type MySubmission = {
  status: "pending" | "rejected";
  rejectReason: string | null;
  submittedAt: string;
};

/**
 * What the employee should be told about their last submission: the one
 * waiting, or the last refusal until they send another. An approved one is
 * just their photo now, so it says nothing.
 */
export async function submissionOf(
  employeeId: string
): Promise<MySubmission | null> {
  const [latest] = await db
    .select({
      status: sub.status,
      rejectReason: sub.rejectReason,
      submittedAt: sub.submittedAt,
    })
    .from(sub)
    .where(eq(sub.employeeId, employeeId))
    .orderBy(desc(sub.submittedAt))
    .limit(1);
  if (!latest || latest.status === "approved") return null;
  return {
    status: latest.status,
    rejectReason: latest.rejectReason,
    submittedAt: latest.submittedAt.toISOString(),
  };
}

/** The file name of the employee's pending submission, or `null`. */
export async function pendingFileOf(
  employeeId: string
): Promise<string | null> {
  const [row] = await db
    .select({ fileName: sub.fileName })
    .from(sub)
    .where(and(eq(sub.employeeId, employeeId), eq(sub.status, "pending")))
    .limit(1);
  return row?.fileName ?? null;
}
