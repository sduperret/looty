-- Étiquettes GitHub reprises sur les tâches (ADR 0026) : dernier état lu, pour ne retirer que celles venues de GitHub.
ALTER TABLE github_issues ADD COLUMN IF NOT EXISTS labels TEXT[] NOT NULL DEFAULT '{}';

-- Tableaux déjà reliés : tout relire une fois.
UPDATE github_issues SET content_hash = '';
UPDATE github_boards SET synced_until = '2008-01-01', last_sync_at = NULL WHERE synced_until IS NOT NULL;
