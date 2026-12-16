/**
 * What the rest of the API takes from the external sources: the read-only
 * adapters for Nakula, savera, unggul and the fingerprint machines. Per
 * ADR-0007 only the ingest stages read them. NIK normalisation, the
 * cross-system join key, lives in `libs/nik.ts`.
 */

export * from "./fingerprint";
export * from "./fingerprint-live";
export * from "./nakula";
export * from "./savera";
export * from "./unggul";
