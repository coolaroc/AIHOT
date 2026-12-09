-- Support fast ?symbol= lookups over publications.assets jsonb arrays.
CREATE INDEX CONCURRENTLY IF NOT EXISTS publications_assets_gin_idx ON publications USING gin (assets jsonb_path_ops);
