CREATE TABLE IF NOT EXISTS main_event_outlooks (
  event_key text NOT NULL,
  revision text NOT NULL,
  candidates jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (event_key, revision)
);
