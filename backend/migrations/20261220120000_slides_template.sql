-- Modèles de présentation (#533, ADR 0023) : une présentation marquée « modèle » par un administrateur est proposée
-- à tout l'espace de travail à la création d'une présentation. Un drapeau de la page, pas une table à part.
ALTER TABLE pages_all ADD COLUMN IF NOT EXISTS is_template BOOLEAN NOT NULL DEFAULT false;
CREATE OR REPLACE VIEW pages AS SELECT * FROM pages_all WHERE deleted_at IS NULL;
