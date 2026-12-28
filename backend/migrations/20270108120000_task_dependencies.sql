-- Dépendances entre tâches (GLOSSARY, ADR 0030) : `task_id` attend que `blocker_id` soit terminée.
CREATE TABLE task_dependencies (
    task_id UUID NOT NULL REFERENCES tasks_all(id) ON DELETE CASCADE,
    blocker_id UUID NOT NULL REFERENCES tasks_all(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (task_id, blocker_id),
    CHECK (task_id <> blocker_id)
);
CREATE INDEX idx_task_dependencies_blocker ON task_dependencies(blocker_id);

-- Liens en vigueur. Une tâche à la corbeille, devenue personnelle ou partie dans un autre espace
-- garde ses liens sans les montrer : ils reviennent si elle revient.
CREATE VIEW live_task_dependencies AS
SELECT d.task_id, d.blocker_id
FROM task_dependencies d
JOIN tasks_all t ON t.id = d.task_id AND t.deleted_at IS NULL
JOIN tasks_all b ON b.id = d.blocker_id AND b.deleted_at IS NULL
JOIN board_columns tc ON tc.id = t.column_id
JOIN board_columns bc ON bc.id = b.column_id
JOIN boards tb ON tb.id = tc.board_id
JOIN boards bb ON bb.id = bc.board_id
WHERE tb.workspace_id = bb.workspace_id AND (b.private_to IS NULL OR b.private_to = t.private_to);
