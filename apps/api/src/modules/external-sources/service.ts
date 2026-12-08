/**
 * What the rest of the API takes from the external sources: NIK
 * normalisation, and the read-only adapters for Nakula, savera, unggul and the
 * fingerprint machines. Per ADR-0007 only the ingest stages read the adapters;
 * everything else only normalises a NIK.
 */

export * from "./fingerprint";
export * from "./fingerprint-live";
export * from "./nakula";
export * from "./nik";
export * from "./savera";
export * from "./unggul";
