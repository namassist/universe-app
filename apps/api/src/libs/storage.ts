/**
 * Uploaded-file storage: sound clips (design D7), employee photos (D8) and the
 * mobile app's APKs.
 *
 * The bytes live on the filesystem under a configured directory and are served
 * with `Bun.file`, which is a lazy handle: the file never enters this process's
 * heap, and after the first read the OS page cache serves it. Postgres `bytea`
 * was the alternative — it needs no volume and rides the database backup — but
 * every read would pull the whole blob across the connection and de-TOAST it
 * first, which for a clip several kiosks play on a schedule, or a photo on every
 * row of an employee list, is the whole decision.
 *
 * The cost is a directory that has to survive a redeploy. That is why each
 * location is explicit configuration and why `/health` reports on both: a
 * missing volume should surface at startup, not at the first upload.
 *
 * Everything below is parameterised by directory, with two thin sets of
 * wrappers over it. What differs between the two kinds is not the mechanism but
 * the policy — which extensions are kept, and how many bytes are too many — so
 * that is what the wrappers carry and nothing else.
 */

import { mkdir, unlink, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";

import { env } from "../env";

/** Small enough that a hostile file fails fast, ample for a bell or a siren. */
export const MAX_SOUND_BYTES = 2 * 1024 * 1024;

/** A portrait, not a photograph of a machine — generous at this size. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/** Cloudflare refuses a request body above 100 MB, so a bigger APK never arrives. */
export const MAX_APK_BYTES = 100 * 1024 * 1024;

/** Extensions kept from a sound upload. Anything else stores without one. */
const SAFE_EXTENSIONS = new Set([
  ".wav",
  ".mp3",
  ".ogg",
  ".m4a",
  ".aac",
  ".flac",
  ".opus",
  ".webm",
]);

/**
 * Image extensions a photo may be stored under.
 *
 * Unlike the sound list this one is a gate rather than a filter: a sound of an
 * unknown extension still stores (extensionless) because the row records its
 * mime type, while a photo that is not one of these is refused outright — the
 * spec requires an upload that is not an accepted image type to write no file.
 */
const PHOTO_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

/** The extension to store, for an upload whose name carries none usable. */
const PHOTO_EXTENSION_OF_TYPE: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

/* ------------------------------------------------------------------ generic */

/**
 * The name a file is stored under.
 *
 * Generated, never the client's (spec: "the stored filename SHALL be generated
 * by the system"). A UUID plus a vetted extension has no path separators and no
 * `..`, so an upload called `../../etc/passwd` cannot address anything outside
 * the directory — the traversal is not sanitised out of the client's name, the
 * client's name simply never reaches the path.
 */
function generatedName(clientName: string, allowed: Set<string>): string {
  const extension = extname(clientName).toLowerCase();
  const suffix = allowed.has(extension) ? extension : "";
  return `${crypto.randomUUID()}${suffix}`;
}

/** Absolute-enough path for a stored file. Never built from client input. */
const pathIn = (dir: string, fileName: string) => join(dir, fileName);

const ensureDir = (dir: string) => mkdir(dir, { recursive: true });

async function writeIn(
  dir: string,
  fileName: string,
  bytes: ArrayBuffer | Uint8Array
): Promise<void> {
  await ensureDir(dir);
  await writeFile(
    pathIn(dir, fileName),
    bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  );
}

/** Deleting the row deletes the file; a missing file is not an error. */
async function deleteIn(dir: string, fileName: string): Promise<void> {
  try {
    await unlink(pathIn(dir, fileName));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/**
 * Used by /health, alongside the database and cache pings. Writes and removes a
 * probe file rather than calling `access()`: a directory can be reported
 * writable by its mode bits and still refuse a write on a read-only mount or a
 * full volume, and it is the write that matters here.
 */
async function pingDir(dir: string): Promise<boolean> {
  try {
    await ensureDir(dir);
    const probe = join(dir, `.probe-${crypto.randomUUID()}`);
    await writeFile(probe, "");
    await unlink(probe);
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------- sounds */

export const storedFileName = (clientName: string) =>
  generatedName(clientName, SAFE_EXTENSIONS);

export const soundPath = (fileName: string) => pathIn(env.SOUND_DIR, fileName);

export const ensureSoundDir = () => ensureDir(env.SOUND_DIR);

export const writeSound = (fileName: string, bytes: ArrayBuffer) =>
  writeIn(env.SOUND_DIR, fileName, bytes);

export const deleteSound = (fileName: string) =>
  deleteIn(env.SOUND_DIR, fileName);

export const pingSoundStorage = () => pingDir(env.SOUND_DIR);

/* ------------------------------------------------------------------- photos */

/**
 * The name a photo is stored under, or `null` if it may not be stored at all.
 *
 * The extension is taken from the client's name only when it is already on the
 * allow-list, and otherwise from the declared content type — both client-
 * supplied, which is precisely why neither is used as anything but a lookup key
 * into a fixed set. An upload that matches neither is refused rather than
 * stored extensionless: an unknown byte stream under a name a browser will
 * happily fetch is not something to keep.
 */
export function storedPhotoName(
  clientName: string,
  mimeType: string
): string | null {
  const extension = extname(clientName).toLowerCase();
  if (PHOTO_EXTENSIONS.has(extension))
    return `${crypto.randomUUID()}${extension}`;
  const fromType = PHOTO_EXTENSION_OF_TYPE[mimeType.toLowerCase()];
  return fromType ? `${crypto.randomUUID()}${fromType}` : null;
}

/**
 * The content type to serve a stored photo under.
 *
 * Derived from the extension rather than remembered per row, which is exact
 * here and is not for sounds: a photo's extension is one of four this module
 * chose itself in `storedPhotoName`, so there is nothing to look up and nothing
 * a client influenced. The `?? ""` case is unreachable through that function
 * and is only what a hand-placed file would get.
 */
const PHOTO_TYPE_OF_EXTENSION: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export const photoMimeType = (fileName: string): string =>
  PHOTO_TYPE_OF_EXTENSION[extname(fileName).toLowerCase()] ?? "";

/**
 * How long a wall may keep a face it was sent (2026-12-04), for the fleet and
 * the attendance walls' photo routes alike.
 *
 * Both walls ask for `?v=<file name>`, and a replaced photo gets a new file
 * name, so a kept copy can never show the wrong face. Without this every wall
 * fetched every face again at each slide, 700 MB an hour through the tunnel.
 * `private` keeps it on the screen and out of Cloudflare's cache: the face sits
 * behind a login. A day, not a year: the board or the shift decides who may be
 * shown, and a copy kept for a shift and a half is enough to stop the
 * refetching. Only a 200 carries it; a refusal is asked for again.
 */
export const PHOTO_CACHE_CONTROL = "private, max-age=86400, immutable";

export const photoPath = (fileName: string) => pathIn(env.PHOTO_DIR, fileName);

export const ensurePhotoDir = () => ensureDir(env.PHOTO_DIR);

export const writePhoto = (fileName: string, bytes: ArrayBuffer) =>
  writeIn(env.PHOTO_DIR, fileName, bytes);

export const deletePhoto = (fileName: string) =>
  deleteIn(env.PHOTO_DIR, fileName);

export const pingPhotoStorage = () => pingDir(env.PHOTO_DIR);

/* ------------------------------------------------------------ import staging */

/**
 * A roster upload, held between its preview and the page after it (design D8).
 *
 * Unlike sounds and photos, nothing in the database refers to these and none of
 * them is meant to survive: the name is the preview token, the bytes are a copy
 * of a file the operator still has, and a sweeper or a redeploy losing them
 * costs a re-upload rather than a record. `/health` reports the directory all
 * the same — an unwritable one turns every roster preview past page one into a
 * confusing 404, and that is worth catching at startup.
 */
export const importPath = (fileName: string) =>
  pathIn(env.IMPORT_DIR, fileName);

export const writeImport = (fileName: string, bytes: ArrayBuffer) =>
  writeIn(env.IMPORT_DIR, fileName, bytes);

export const deleteImport = (fileName: string) =>
  deleteIn(env.IMPORT_DIR, fileName);

export const pingImportStorage = () => pingDir(env.IMPORT_DIR);

/* --------------------------------------------------------------------- apks */

/**
 * A release's APK. The name is always generated with `.apk`: what the file is
 * was settled by reading its manifest, so the client's name contributes
 * nothing.
 */
export const storedApkName = () => `${crypto.randomUUID()}.apk`;

export const apkPath = (fileName: string) => pathIn(env.APK_DIR, fileName);

export const writeApk = (fileName: string, bytes: Uint8Array) =>
  writeIn(env.APK_DIR, fileName, bytes);

export const deleteApk = (fileName: string) => deleteIn(env.APK_DIR, fileName);

export const pingApkStorage = () => pingDir(env.APK_DIR);
