-- Structured tradable/macro asset tags extracted during editorial analysis (crypto tickers, US equities, macro).
ALTER TABLE publications ADD COLUMN IF NOT EXISTS assets jsonb NOT NULL DEFAULT '[]'::jsonb;
