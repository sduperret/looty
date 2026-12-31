-- Stockages externes connectés par chaque personne (GLOSSARY, ADR 0033). `root_url` : dossier WebDAV de départ.
CREATE TABLE external_storages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- nextcloud : mot de passe d'application obtenu par Looty, à révoquer à la déconnexion. Les autres, en WebDAV, ne
    -- diffèrent que par leur nom et par ce que la reconnexion demande.
    kind TEXT NOT NULL CHECK (kind IN ('nextcloud', 'opencloud', 'owncloud', 'seafile', 'other')),
    name TEXT NOT NULL,
    root_url TEXT NOT NULL,
    username TEXT NOT NULL,
    password_enc TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, root_url, username)
);

-- Liens d'une tâche. Séparés des pièces jointes, que les applications installées lisent comme des fichiers de Looty.
CREATE TABLE task_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks_all(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_task_links_task ON task_links(task_id);
