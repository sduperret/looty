-- Extension « Flux de travail » (issue #641, ADR 0031) : limites de colonnes et tâches dormantes.

ALTER TABLE board_columns
    ADD COLUMN wip_limit INTEGER CHECK (wip_limit IS NULL OR (wip_limit >= 1 AND wip_limit <= 999));

ALTER TABLE boards
    ADD COLUMN stale_days INTEGER DEFAULT 14 CHECK (stale_days IS NULL OR (stale_days >= 1 AND stale_days <= 365));

ALTER TABLE tasks_all
    ADD COLUMN entered_column_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE OR REPLACE VIEW tasks AS SELECT * FROM tasks_all WHERE deleted_at IS NULL;

CREATE OR REPLACE FUNCTION tasks_track_column_entry() RETURNS trigger AS $$
BEGIN
    IF NEW.column_id IS DISTINCT FROM OLD.column_id THEN
        NEW.entered_column_at := NOW();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_tasks_track_column_entry ON tasks_all;
CREATE TRIGGER trg_tasks_track_column_entry
    BEFORE UPDATE OF column_id ON tasks_all
    FOR EACH ROW
    EXECUTE FUNCTION tasks_track_column_entry();
