-- 0008_reply_manual_classification: a rep's manual classification is stored too (requirements 7).
-- A manual row has model 'manual', no confidence and no stop probability (both NULL), and human_confirmed = 1.
-- SQLite cannot relax NOT NULL in place, so the table is rebuilt with the same columns and the data is copied.
CREATE TABLE reply_classifications_new (
  id TEXT PRIMARY KEY,
  lead_id TEXT NOT NULL REFERENCES leads (id),
  intent TEXT NOT NULL CHECK (intent IN (
    'interested', 'question', 'considering', 'decline', 'stop', 'auto_reply', 'other'
  )),
  confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  stop_probability REAL CHECK (stop_probability IS NULL OR (stop_probability >= 0 AND stop_probability <= 1)),
  model TEXT NOT NULL,
  human_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (human_confirmed IN (0, 1)),
  classified_at TEXT NOT NULL,
  CHECK ((model = 'manual') = (confidence IS NULL AND stop_probability IS NULL)),
  CHECK (model <> 'manual' OR human_confirmed = 1)
);

INSERT INTO reply_classifications_new (id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at)
  SELECT id, lead_id, intent, confidence, stop_probability, model, human_confirmed, classified_at FROM reply_classifications;

DROP TABLE reply_classifications;

ALTER TABLE reply_classifications_new RENAME TO reply_classifications;
