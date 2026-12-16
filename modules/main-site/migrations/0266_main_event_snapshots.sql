CREATE TABLE IF NOT EXISTS main_event_snapshots (
  source_key text NOT NULL,
  sampled_at timestamptz NOT NULL,
  body_hash text NOT NULL,
  facts jsonb NOT NULL,
  PRIMARY KEY (source_key, sampled_at)
);
