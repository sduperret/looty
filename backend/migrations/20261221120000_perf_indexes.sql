-- Index partiels pour les deux balayages periodiques : annonces de presentations (15 s) et rappels
-- d'echeance (10 min). Les predicats reprennent ceux des requetes (vues `pages` / `tasks` = deleted_at IS NULL).
CREATE INDEX IF NOT EXISTS idx_pages_all_slides_due ON pages_all (slides_updated_at)
    WHERE default_view = 'slides' AND slides_updated_at IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_all_due ON tasks_all (due_date)
    WHERE NOT is_completed AND due_date IS NOT NULL AND deleted_at IS NULL;
