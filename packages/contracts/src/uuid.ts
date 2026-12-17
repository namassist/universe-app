/** Ids are uuids; anything else cannot match and must not reach a uuid cast.
    Stricter than a schema's uuid format, which also admits `urn:uuid:`. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: string) => UUID.test(value);
