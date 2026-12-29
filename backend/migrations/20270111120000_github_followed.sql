-- Dépôts publics suivis sans que l'application y soit installée (ADR 0026).

ALTER TABLE github_boards ADD COLUMN followed BOOLEAN NOT NULL DEFAULT FALSE;
-- Titre changé dans Looty : celui de GitHub ne le remplace plus. Seulement pour un dépôt suivi.
ALTER TABLE github_issues ADD COLUMN own_title BOOLEAN NOT NULL DEFAULT FALSE;
-- Jeton personnel, pour écrire là où l'application n'est pas installée.
ALTER TABLE github_accounts ADD COLUMN public_token_enc TEXT;
