-- Webhooks entrants d'un tableau (GLOSSARY, ADR 0032). Le secret de l'adresse n'est gardé qu'en empreinte.
CREATE TABLE board_hooks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id UUID NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    column_id UUID REFERENCES board_columns(id) ON DELETE SET NULL,
    secret_hash TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_received_at TIMESTAMPTZ
);
CREATE INDEX idx_board_hooks_board ON board_hooks(board_id);

-- Tâches créées par un webhook. Le nom survit au webhook. `sent_*` : dernières valeurs écrites par le webhook ; un champ
-- qui en diffère a été modifié par quelqu'un.
CREATE TABLE board_hook_tasks (
    task_id UUID PRIMARY KEY REFERENCES tasks_all(id) ON DELETE CASCADE,
    hook_id UUID REFERENCES board_hooks(id) ON DELETE SET NULL,
    hook_name TEXT NOT NULL,
    key TEXT,
    sent_title TEXT,
    sent_description TEXT,
    sent_priority INTEGER,
    sent_due_date TIMESTAMPTZ
);
CREATE INDEX idx_board_hook_tasks_hook ON board_hook_tasks(hook_id, key);

-- Derniers messages reçus, sans leur contenu.
CREATE TABLE board_hook_messages (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    hook_id UUID NOT NULL REFERENCES board_hooks(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    reason TEXT,
    task_id UUID REFERENCES tasks_all(id) ON DELETE SET NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_board_hook_messages_hook ON board_hook_messages(hook_id, id DESC);
CREATE INDEX idx_board_hook_messages_task ON board_hook_messages(task_id);
