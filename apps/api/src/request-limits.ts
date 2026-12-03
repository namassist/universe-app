/**
 * The largest request body the server reads, in place of Bun's 128 MB
 * default: enough for the largest upload the API accepts (an employee photo)
 * and its multipart frame, and no more. Anything bigger is refused before it
 * is parsed (`Bun.serve`'s `maxRequestBodySize`, set in `index.ts`).
 */

import { MAX_IMPORT_BYTES } from "./routes/import-columns";
import { MAX_PHOTO_BYTES, MAX_SOUND_BYTES } from "./storage";

/** Room for the multipart boundaries and part headers around a file. */
const MULTIPART_HEADROOM = 1024 * 1024;

export const MAX_REQUEST_BYTES =
  Math.max(MAX_PHOTO_BYTES, MAX_SOUND_BYTES, MAX_IMPORT_BYTES) +
  MULTIPART_HEADROOM;
