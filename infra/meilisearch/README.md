# Meilisearch Infrastructure Notes

Meilisearch is configured via environment variables in `docker-compose.yml` and `.env.example`:

- `MEILI_ENV`: `development` or `production`
- `MEILI_MASTER_KEY`: Master API key (never commit real production keys)
- `MEILI_NO_ANALYTICS`: Telemetry opt-out (`true` by default)

Course index settings (searchable, filterable, and sortable attributes) will be configured programmatically by the NestJS `SearchModule` in Step 6.
