# External sources are read-only and only the ingest stages read them

savera and the booths are read by the ingest stages alone, never from a request path. A slow or down source then cannot hang a screen, and every readiness judgement works from a stored snapshot (`ftw_readings`, `finger_readings`) that can be audited afterwards.
