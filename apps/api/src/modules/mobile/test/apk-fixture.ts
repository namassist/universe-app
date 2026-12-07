/**
 * Test-only: a small but real APK, built byte by byte.
 *
 * An APK is a zip whose `AndroidManifest.xml` is Android's binary XML (AXML),
 * not text. This writes that format the way `aapt2` does — a string pool, a
 * resource map naming the `android:` attributes by id, and the element chunks —
 * so the reader is tested against the format itself rather than against a
 * binary checked into the repo. Nothing outside `*.test.ts` imports this.
 */

import { strToU8, zipSync } from "fflate";

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_NAMESPACE_TYPE = 0x0100;
const RES_XML_END_NAMESPACE_TYPE = 0x0101;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const RES_XML_END_ELEMENT_TYPE = 0x0103;

const TYPE_REFERENCE = 0x01;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;

const NO_INDEX = 0xffffffff;
const ANDROID_NS = "http://schemas.android.com/apk/res/android";

export type FixtureManifest = {
  packageName: string;
  versionCode: number;
  versionName: string;
  /** Encode the string pool as UTF-8 (aapt2's default) rather than UTF-16. */
  utf8?: boolean;
  /** Blank the attribute names, as shrinkers do; only the resource map names them. */
  stripAttributeNames?: boolean;
  /** Write versionName as a resource reference rather than a literal. */
  versionNameAsReference?: boolean;
};

class Bytes {
  private readonly parts: number[] = [];
  u8(n: number) {
    this.parts.push(n & 0xff);
    return this;
  }
  u16(n: number) {
    return this.u8(n).u8(n >>> 8);
  }
  u32(n: number) {
    return this.u16(n & 0xffff).u16(n >>> 16);
  }
  raw(bytes: Iterable<number>) {
    for (const b of bytes) this.parts.push(b);
    return this;
  }
  pad4() {
    while (this.parts.length % 4) this.parts.push(0);
    return this;
  }
  get length() {
    return this.parts.length;
  }
  toArray() {
    return this.parts;
  }
}

function stringPool(strings: string[], utf8: boolean): number[] {
  const data = new Bytes();
  const offsets: number[] = [];
  for (const s of strings) {
    offsets.push(data.length);
    if (utf8) {
      const bytes = strToU8(s);
      data.u8(s.length).u8(bytes.length).raw(bytes).u8(0);
    } else {
      data.u16(s.length);
      for (let i = 0; i < s.length; i++) data.u16(s.charCodeAt(i));
      data.u16(0);
    }
  }
  data.pad4();

  const headerSize = 28;
  const stringsStart = headerSize + 4 * strings.length;
  const chunk = new Bytes()
    .u16(RES_STRING_POOL_TYPE)
    .u16(headerSize)
    .u32(stringsStart + data.length)
    .u32(strings.length)
    .u32(0)
    .u32(utf8 ? 1 << 8 : 0)
    .u32(stringsStart)
    .u32(0);
  for (const o of offsets) chunk.u32(o);
  return chunk.raw(data.toArray()).toArray();
}

/** The binary `AndroidManifest.xml` for one manifest element. */
export function buildManifestXml(m: FixtureManifest): Uint8Array {
  // Attribute names come first, so the resource map covers exactly them.
  const strings = [
    m.stripAttributeNames ? "" : "versionCode",
    m.stripAttributeNames ? "" : "versionName",
    "android",
    ANDROID_NS,
    "package",
    "manifest",
    m.packageName,
    m.versionName,
  ];
  const at = (s: string) => strings.indexOf(s);
  const [VERSION_CODE, VERSION_NAME] = [0, 1];

  const attrs: Array<
    [ns: number, name: number, raw: number, type: number, data: number]
  > = [
    [at(ANDROID_NS), VERSION_CODE, NO_INDEX, TYPE_INT_DEC, m.versionCode],
    m.versionNameAsReference
      ? [at(ANDROID_NS), VERSION_NAME, NO_INDEX, TYPE_REFERENCE, 0x7f0f0001]
      : [at(ANDROID_NS), VERSION_NAME, 7, TYPE_STRING, 7],
    [NO_INDEX, at("package"), 6, TYPE_STRING, 6],
  ];

  const body = new Bytes().raw(stringPool(strings, m.utf8 ?? false));

  // android:versionCode, android:versionName
  body
    .u16(RES_XML_RESOURCE_MAP_TYPE)
    .u16(8)
    .u32(16)
    .u32(0x0101021b)
    .u32(0x0101021c);

  body
    .u16(RES_XML_START_NAMESPACE_TYPE)
    .u16(16)
    .u32(24)
    .u32(1)
    .u32(NO_INDEX)
    .u32(at("android"))
    .u32(at(ANDROID_NS));

  body
    .u16(RES_XML_START_ELEMENT_TYPE)
    .u16(16)
    .u32(16 + 20 + 20 * attrs.length)
    .u32(1)
    .u32(NO_INDEX)
    .u32(NO_INDEX)
    .u32(at("manifest"))
    .u16(20)
    .u16(20)
    .u16(attrs.length)
    .u16(0)
    .u16(0)
    .u16(0);
  for (const [ns, name, raw, type, data] of attrs)
    body.u32(ns).u32(name).u32(raw).u16(8).u8(0).u8(type).u32(data);

  body
    .u16(RES_XML_END_ELEMENT_TYPE)
    .u16(16)
    .u32(24)
    .u32(1)
    .u32(NO_INDEX)
    .u32(NO_INDEX)
    .u32(at("manifest"));
  body
    .u16(RES_XML_END_NAMESPACE_TYPE)
    .u16(16)
    .u32(24)
    .u32(1)
    .u32(NO_INDEX)
    .u32(at("android"))
    .u32(at(ANDROID_NS));

  const file = new Bytes()
    .u16(RES_XML_TYPE)
    .u16(8)
    .u32(8 + body.length)
    .raw(body.toArray());
  return Uint8Array.from(file.toArray());
}

/** A zip holding that manifest and a stand-in `classes.dex`, as an APK does. */
export function buildApk(m: FixtureManifest): Uint8Array {
  return zipSync({
    "AndroidManifest.xml": buildManifestXml(m),
    "classes.dex": strToU8("dex\n035\0"),
  });
}
