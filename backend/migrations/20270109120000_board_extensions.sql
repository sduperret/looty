-- Extensions actives d'un tableau (GLOSSARY, ADR 0031). À part d'`automations`, que les clients remplacent en entier.
ALTER TABLE boards ADD COLUMN extensions TEXT[] NOT NULL DEFAULT '{}';

-- Ce qui sert déjà reste en service.
UPDATE boards b SET extensions =
    CASE WHEN EXISTS(SELECT 1 FROM github_boards g WHERE g.board_id = b.id) THEN ARRAY['github'] ELSE '{}' END
    || CASE WHEN b.mail_column_id IS NOT NULL OR EXISTS(SELECT 1 FROM mail_intake_messages m WHERE m.board_id = b.id) THEN ARRAY['email'] ELSE '{}' END
WHERE b.mail_column_id IS NOT NULL
   OR EXISTS(SELECT 1 FROM github_boards g WHERE g.board_id = b.id)
   OR EXISTS(SELECT 1 FROM mail_intake_messages m WHERE m.board_id = b.id);
