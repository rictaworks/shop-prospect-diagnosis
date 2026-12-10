-- Requirements 5.4: the AI-generated text is kept next to the editable text, so the edit amount
-- (character-level difference ratio) can be computed when the draft is marked as sent.
-- NULL for a draft the rep wrote by hand: it has no AI baseline.
ALTER TABLE drafts ADD COLUMN ai_body TEXT;
