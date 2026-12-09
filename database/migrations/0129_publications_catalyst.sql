-- Structured market catalyst classification (type and impact) extracted during editorial analysis.
ALTER TABLE publications ADD COLUMN IF NOT EXISTS catalyst jsonb;
