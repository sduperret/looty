-- Sous-issues (ADR 0026) : issue parente à la dernière lecture, « propriétaire/dépôt#numéro ».
ALTER TABLE github_issues ADD COLUMN IF NOT EXISTS parent TEXT;
CREATE INDEX IF NOT EXISTS idx_github_issues_parent ON github_issues(board_id, lower(parent)) WHERE parent IS NOT NULL;

-- Tableaux déjà reliés : tout relire une fois.
UPDATE github_boards SET synced_until = '2008-01-01', last_sync_at = NULL WHERE synced_until IS NOT NULL;
