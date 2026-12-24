-- Étiquettes et personnes suivies dans les deux sens (ADR 0026).
-- Étiquettes du dépôt ; NULL : jamais lues.
ALTER TABLE github_boards ADD COLUMN IF NOT EXISTS labels TEXT[];
-- Comptes GitHub assignés à la dernière lecture ; NULL : jamais lus, la première lecture ne change alors rien.
ALTER TABLE github_issues ADD COLUMN IF NOT EXISTS assignees BIGINT[];
UPDATE github_boards SET last_sync_at = NULL WHERE synced_until IS NOT NULL;
