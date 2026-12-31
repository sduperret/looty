-- Date de fin d'une tâche, pour la synthèse des tableaux (ADR 0034).
-- Un déclencheur, car `is_completed` est modifié à une dizaine d'endroits.

ALTER TABLE tasks_all ADD COLUMN completed_at TIMESTAMPTZ;

CREATE OR REPLACE VIEW tasks AS SELECT * FROM tasks_all WHERE deleted_at IS NULL;

CREATE FUNCTION tasks_track_completion() RETURNS trigger AS $$
BEGIN
    IF NOT NEW.is_completed THEN
        NEW.completed_at := NULL;
    ELSIF TG_OP = 'INSERT' OR NOT OLD.is_completed THEN
        NEW.completed_at := NOW();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_tasks_track_completion
    BEFORE INSERT OR UPDATE OF is_completed ON tasks_all
    FOR EACH ROW
    EXECUTE FUNCTION tasks_track_completion();

-- Tâches déjà terminées : la date vient de l'historique, gardé 30 jours. Sans trace, elle reste
-- inconnue : `updated_at` change à chaque modification et donnerait une fausse date.
UPDATE tasks_all t SET completed_at = a.at
FROM (
    SELECT ta.task_id, MAX(ta.created_at) AS at
    FROM task_activities ta
    JOIN tasks_all x ON x.id = ta.task_id AND x.is_completed
    JOIN board_columns c ON c.id = x.column_id
    JOIN boards b ON b.id = c.board_id
    WHERE (ta.activity_type = 'toggle_validation' AND ta.new_value->>'is_completed' = 'true')
       OR (ta.activity_type = 'move_column' AND ta.new_value->>'column_id' = b.automations->>'on_complete_move_to')
    GROUP BY ta.task_id
) a
WHERE a.task_id = t.id;
