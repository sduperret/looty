-- Tableaux reliés à un dépôt GitHub (ADR 0026).

CREATE TABLE IF NOT EXISTS github_app (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    app_id BIGINT NOT NULL,
    name TEXT NOT NULL,
    html_url TEXT NOT NULL,
    owner_login TEXT,
    client_id TEXT NOT NULL,
    client_secret_enc TEXT NOT NULL,
    private_key_enc TEXT NOT NULL,
    -- NULL : créée sans webhook (instance injoignable depuis Internet).
    webhook_secret_enc TEXT,
    last_webhook_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS github_accounts (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    github_id BIGINT NOT NULL UNIQUE,
    login TEXT NOT NULL,
    token_enc TEXT NOT NULL,
    refresh_enc TEXT,
    expires_at TIMESTAMPTZ,
    broken BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS github_boards (
    board_id UUID PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
    repo_id BIGINT NOT NULL,
    repo TEXT NOT NULL,
    private BOOLEAN NOT NULL,
    label TEXT,
    open_column_id UUID REFERENCES board_columns(id) ON DELETE SET NULL,
    linked_by UUID REFERENCES users(id) ON DELETE SET NULL,
    -- Issues modifiées depuis cette date à relire ; NULL : premier import pas encore fini.
    synced_until TIMESTAMPTZ,
    last_sync_at TIMESTAMPTZ,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_github_boards_repo ON github_boards(repo_id);

CREATE TABLE IF NOT EXISTS github_issues (
    board_id UUID NOT NULL REFERENCES github_boards(board_id) ON DELETE CASCADE,
    number BIGINT NOT NULL,
    -- NULL : tâche supprimée dans Looty ou issue supprimée sur GitHub ; la ligne reste pour ne pas la réimporter.
    task_id UUID UNIQUE REFERENCES tasks_all(id) ON DELETE SET NULL,
    url TEXT NOT NULL,
    state VARCHAR(10) NOT NULL,
    state_by TEXT,
    content_hash TEXT NOT NULL,
    PRIMARY KEY (board_id, number)
);
