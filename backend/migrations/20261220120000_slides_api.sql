-- API publique des présentations (#550, ADR 0023) : plan, notes et Markdown calculés par le serveur de
-- collaboration à chaque enregistrement (mêmes règles que l'export Markdown de l'interface), pour que le
-- backend ne lise jamais le Yjs. `slides_event_at` : dernier événement webhook « presentation.* » émis
-- (anti-rebond, cinq minutes par présentation).
ALTER TABLE pages_all
    -- [{ "title": "...", "text": "<corps en Markdown>", "notes": "..." }], une entrée par diapositive.
    ADD COLUMN IF NOT EXISTS slides_outline JSONB,
    ADD COLUMN IF NOT EXISTS slides_markdown TEXT,
    ADD COLUMN IF NOT EXISTS slides_event_at TIMESTAMPTZ;

-- Les présentations existantes n'ont rien à annoncer avant leur prochaine modification.
UPDATE pages_all SET slides_event_at = COALESCE(slides_updated_at, NOW()) WHERE default_view = 'slides' AND slides_event_at IS NULL;

CREATE OR REPLACE VIEW pages AS SELECT * FROM pages_all WHERE deleted_at IS NULL;
