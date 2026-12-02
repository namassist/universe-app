/**
 *   bun --env-file=.env test src/request-limits.test.ts
 */
import { describe, expect, test } from "bun:test";

import { MAX_REQUEST_BYTES } from "./request-limits";
import { MAX_IMPORT_BYTES } from "./routes/import-columns";
import { MAX_PHOTO_BYTES, MAX_SOUND_BYTES } from "./storage";

describe("MAX_REQUEST_BYTES", () => {
  test("lets the largest upload through, with room for its multipart frame", () => {
    for (const limit of [MAX_PHOTO_BYTES, MAX_SOUND_BYTES, MAX_IMPORT_BYTES])
      expect(MAX_REQUEST_BYTES).toBeGreaterThan(limit);
  });

  test("is far below Bun's own 128 MB default", () => {
    expect(MAX_REQUEST_BYTES).toBeLessThanOrEqual(16 * 1024 * 1024);
  });
});
