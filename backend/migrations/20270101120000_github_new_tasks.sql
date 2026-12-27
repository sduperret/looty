-- Dépôt où proposer une issue pour chaque nouvelle tâche du tableau (ADR 0026) ; aucun : les tâches restent dans Looty.
ALTER TABLE github_boards ADD COLUMN IF NOT EXISTS new_tasks BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS idx_github_boards_new_tasks ON github_boards(board_id) WHERE new_tasks;
