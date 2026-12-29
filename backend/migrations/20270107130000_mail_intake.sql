-- Tâches par e-mail (ADR 0029) : une boîte dédiée par instance, l'expéditeur reconnu par son adresse vérifiée.
CREATE TABLE mail_intake (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    address VARCHAR(255) NOT NULL,
    imap_host VARCHAR(255) NOT NULL,
    imap_port INTEGER NOT NULL,
    security VARCHAR(10) NOT NULL CHECK (security IN ('tls', 'starttls')),
    username VARCHAR(255) NOT NULL,
    password_enc TEXT NOT NULL,
    -- Dossier où vont les messages traités, supprimés après keep_days jours.
    folder TEXT NOT NULL,
    keep_days INTEGER NOT NULL DEFAULT 30 CHECK (keep_days BETWEEN 15 AND 365),
    -- Tant que le message d'essai envoyé à l'adresse en « + » n'est pas arrivé, rien n'est traité.
    active BOOLEAN NOT NULL DEFAULT FALSE,
    test_token VARCHAR(40) NOT NULL,
    test_sent_at TIMESTAMPTZ,
    uid_validity BIGINT,
    -- Les messages déjà présents à la configuration ne sont jamais touchés.
    first_uid BIGINT NOT NULL DEFAULT 1,
    last_check_at TIMESTAMPTZ,
    last_error TEXT
);

CREATE TABLE mail_intake_messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL DEFAULT '',
    raw_sha256 TEXT NOT NULL,
    from_addr TEXT NOT NULL DEFAULT '',
    subject TEXT NOT NULL DEFAULT '',
    excerpt TEXT NOT NULL DEFAULT '',
    board_id UUID REFERENCES boards(id) ON DELETE SET NULL,
    status VARCHAR(10) NOT NULL CHECK (status IN ('created', 'pending', 'ignored', 'rejected')),
    reason VARCHAR(30),
    task_id UUID REFERENCES tasks_all(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Un même message reçu deux fois ne crée qu'une tâche.
CREATE UNIQUE INDEX idx_mail_intake_messages_once ON mail_intake_messages(user_id, message_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_mail_intake_messages_task ON mail_intake_messages(task_id);
CREATE INDEX idx_mail_intake_messages_status ON mail_intake_messages(status, created_at);

-- Adresses dont l'appartenance est prouvée : par le fournisseur OIDC, ou par un lien reçu à cette adresse.
CREATE TABLE user_emails (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email VARCHAR(255) NOT NULL CHECK (email = lower(email)),
    source VARCHAR(10) NOT NULL CHECK (source IN ('oidc', 'manual')),
    provider TEXT NOT NULL DEFAULT '',
    verified_at TIMESTAMPTZ,
    token_hash TEXT,
    token_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, email, source, provider)
);
CREATE INDEX idx_user_emails_verified ON user_emails(email) WHERE verified_at IS NOT NULL;

ALTER TABLE users ADD COLUMN mail_board_id UUID REFERENCES boards(id) ON DELETE SET NULL;
ALTER TABLE boards ADD COLUMN mail_alias VARCHAR(40);
ALTER TABLE boards ADD COLUMN mail_column_id UUID REFERENCES board_columns(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX idx_boards_mail_alias ON boards(mail_alias) WHERE mail_alias IS NOT NULL;
