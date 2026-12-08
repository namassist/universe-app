/**
 * Who an uploaded APK says it is: its package, `versionCode` and
 * `versionName`, read from the binary `AndroidManifest.xml` inside it.
 *
 * Read rather than typed (owner, 2026-12-05): a release whose stated build
 * differs from the build inside the file has every phone offering the same
 * update forever, because installing it never reaches the build the server
 * advertised.
 *
 * The manifest in an APK is Android's binary XML (AXML): a string pool, an
 * optional resource map, then one chunk per node. Only the first element,
 * `<manifest>`, is read, and only three of its attributes. The `android:`
 * attributes are matched by name and, failing that, by resource id, because a
 * shrinker may blank the names and leave only the ids. Every read is bounds-
 * checked: the file is an upload, and a malformed one must be refused, not
 * read past its end.
 */

import { unzipSync } from "fflate";

export type ApkManifest = {
  packageName: string;
  versionCode: number;
  versionName: string;
};

/** A file that cannot be released, with the reason in the admin's words. */
export class ApkManifestError extends Error {}

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;

const UTF8_FLAG = 1 << 8;
const NO_INDEX = 0xffffffff;

const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;

/** `android:versionCode` and `android:versionName` in the framework's table. */
const ATTR_VERSION_CODE = 0x0101021b;
const ATTR_VERSION_NAME = 0x0101021c;

const MANIFEST_ENTRY = "AndroidManifest.xml";

/**
 * Far above any real manifest (a large app's is a few hundred KB), and the
 * cap is checked against the size the zip declares, before anything is
 * inflated: a crafted entry cannot make the API allocate gigabytes.
 */
export const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

/** Android's own limits are looser; nothing longer is a version name. */
const MAX_VERSION_NAME = 64;
const MAX_PACKAGE_NAME = 255;
/** Two or more dot-separated Java identifiers, as Android requires. */
const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

/** Strings by index, decoded only when asked for. */
type StringPool = (index: number) => string | undefined;
const EMPTY_POOL: StringPool = () => undefined;

type Attribute = { type: number; data: number; raw: string | null };

export function readApkManifest(apk: Uint8Array): ApkManifest {
  return readManifestXml(manifestBytes(apk));
}

function manifestBytes(apk: Uint8Array): Uint8Array {
  let entries: Record<string, Uint8Array>;
  let oversized = false;
  try {
    // Only the manifest is inflated; the rest of the archive is skipped.
    entries = unzipSync(apk, {
      filter: (f) => {
        if (f.name !== MANIFEST_ENTRY) return false;
        oversized = f.originalSize > MAX_MANIFEST_BYTES;
        return !oversized;
      },
    });
  } catch {
    throw new ApkManifestError("Berkas bukan APK yang valid");
  }
  if (oversized)
    throw new ApkManifestError("AndroidManifest.xml di APK terlalu besar");
  const manifest = entries[MANIFEST_ENTRY];
  if (!manifest)
    throw new ApkManifestError("APK tidak berisi AndroidManifest.xml");
  return manifest;
}

function readManifestXml(bytes: Uint8Array): ApkManifest {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    return readChunks(view);
  } catch (error) {
    if (error instanceof ApkManifestError) throw error;
    // A DataView read past the end is a RangeError: the file is cut short.
    throw new ApkManifestError("AndroidManifest.xml di APK rusak");
  }
}

function readChunks(view: DataView): ApkManifest {
  if (view.byteLength < 8 || view.getUint16(0, true) !== RES_XML_TYPE)
    throw new ApkManifestError("AndroidManifest.xml di APK rusak");

  const end = Math.min(view.getUint32(4, true), view.byteLength);
  let strings = EMPTY_POOL;
  let resourceIds: number[] = [];

  for (let at = view.getUint16(2, true); at + 8 <= end;) {
    const type = view.getUint16(at, true);
    const headerSize = view.getUint16(at + 2, true);
    const size = view.getUint32(at + 4, true);
    if (size < 8 || at + size > end)
      throw new ApkManifestError("AndroidManifest.xml di APK rusak");

    if (type === RES_STRING_POOL_TYPE) strings = readStringPool(view, at);
    else if (type === RES_XML_RESOURCE_MAP_TYPE)
      resourceIds = readResourceMap(view, at, headerSize, size);
    else if (type === RES_XML_START_ELEMENT_TYPE) {
      // The first element of a manifest is `<manifest>`; nothing after it
      // is needed, so reading stops here.
      const attrs = readManifestElement(
        view,
        at,
        headerSize,
        strings,
        resourceIds
      );
      return manifestOf(attrs);
    }
    at += size;
  }
  throw new ApkManifestError("AndroidManifest.xml di APK rusak");
}

/**
 * Lazy: only the handful of strings `<manifest>` refers to are decoded, so a
 * pool declaring millions of entries costs nothing until one is asked for.
 */
function readStringPool(view: DataView, at: number): StringPool {
  const count = view.getUint32(at + 8, true);
  const flags = view.getUint32(at + 16, true);
  const stringsStart = view.getUint32(at + 20, true);
  const headerSize = view.getUint16(at + 2, true);
  const utf8 = (flags & UTF8_FLAG) !== 0;

  return (index) => {
    if (index >= count || index === NO_INDEX) return undefined;
    const offset = view.getUint32(at + headerSize + index * 4, true);
    const start = at + stringsStart + offset;
    return utf8 ? readUtf8(view, start) : readUtf16(view, start);
  };
}

/** A UTF-8 entry: its UTF-16 length, its byte length, then the bytes. */
function readUtf8(view: DataView, at: number): string {
  const [, afterChars] = readLength8(view, at);
  const [byteLength, start] = readLength8(view, afterChars);
  if (start + byteLength > view.byteLength) throw new RangeError();
  const bytes = new Uint8Array(
    view.buffer,
    view.byteOffset + start,
    byteLength
  );
  return new TextDecoder().decode(bytes);
}

function readLength8(view: DataView, at: number): [number, number] {
  const first = view.getUint8(at);
  return first & 0x80
    ? [((first & 0x7f) << 8) | view.getUint8(at + 1), at + 2]
    : [first, at + 1];
}

/** A UTF-16 entry: its length in code units, then the units. */
function readUtf16(view: DataView, at: number): string {
  const first = view.getUint16(at, true);
  const [length, start] =
    first & 0x8000
      ? [((first & 0x7fff) << 16) | view.getUint16(at + 2, true), at + 4]
      : [first, at + 2];
  if (start + length * 2 > view.byteLength) throw new RangeError();
  return Buffer.from(view.buffer, view.byteOffset + start, length * 2).toString(
    "utf16le"
  );
}

function readResourceMap(
  view: DataView,
  at: number,
  headerSize: number,
  size: number
): number[] {
  const ids: number[] = [];
  for (let p = at + headerSize; p + 4 <= at + size; p += 4)
    ids.push(view.getUint32(p, true));
  return ids;
}

/** The attributes of `<manifest>`, keyed by the name the reader cares about. */
function readManifestElement(
  view: DataView,
  at: number,
  headerSize: number,
  strings: StringPool,
  resourceIds: number[]
): Map<string, Attribute> {
  const ext = at + headerSize;
  const name = strings(view.getUint32(ext + 4, true));
  if (name !== "manifest")
    throw new ApkManifestError("AndroidManifest.xml di APK rusak");

  const attributeStart = view.getUint16(ext + 8, true);
  const attributeSize = view.getUint16(ext + 10, true);
  const attributeCount = view.getUint16(ext + 12, true);

  const attrs = new Map<string, Attribute>();
  for (let i = 0; i < attributeCount; i++) {
    const a = ext + attributeStart + i * attributeSize;
    const nameIndex = view.getUint32(a + 4, true);
    const rawIndex = view.getUint32(a + 8, true);
    const key = attributeKey(resourceIds[nameIndex], () => strings(nameIndex));
    if (!key) continue;
    const type = view.getUint8(a + 15);
    const data = view.getUint32(a + 16, true);
    // A string's index sits in both fields; some builds leave raw empty.
    const index =
      rawIndex !== NO_INDEX ? rawIndex : type === TYPE_STRING ? data : NO_INDEX;
    attrs.set(key, { type, data, raw: strings(index) ?? null });
  }
  return attrs;
}

/** By resource id when there is one, so a name is decoded only if needed. */
function attributeKey(
  resourceId: number | undefined,
  name: () => string | undefined
): string | null {
  if (resourceId === ATTR_VERSION_CODE) return "versionCode";
  if (resourceId === ATTR_VERSION_NAME) return "versionName";
  const decoded = name();
  return decoded === "package" ||
    decoded === "versionCode" ||
    decoded === "versionName"
    ? decoded
    : null;
}

function manifestOf(attrs: Map<string, Attribute>): ApkManifest {
  const packageName = stringOf(attrs.get("package"));
  if (!packageName)
    throw new ApkManifestError("APK tidak mencantumkan nama package");
  if (packageName.length > MAX_PACKAGE_NAME || !PACKAGE_NAME.test(packageName))
    throw new ApkManifestError("Nama package di APK tidak valid");

  const code = attrs.get("versionCode");
  const versionCode =
    code && (code.type === TYPE_INT_DEC || code.type === TYPE_INT_HEX)
      ? code.data
      : 0;
  // Android caps it at 2100000000; anything above reads as a negative int32.
  if (versionCode <= 0 || versionCode > 2_100_000_000)
    throw new ApkManifestError("versionCode di APK tidak valid");

  const versionName = stringOf(attrs.get("versionName"));
  if (!versionName)
    throw new ApkManifestError(
      "versionName di APK harus berupa teks, bukan referensi resource"
    );
  if (versionName.length > MAX_VERSION_NAME)
    throw new ApkManifestError(
      `versionName di APK lebih dari ${MAX_VERSION_NAME} karakter`
    );

  return { packageName, versionCode, versionName };
}

function stringOf(attr: Attribute | undefined): string | null {
  if (!attr || attr.type !== TYPE_STRING) return null;
  return attr.raw?.trim() || null;
}
