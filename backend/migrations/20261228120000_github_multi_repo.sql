-- Plusieurs dépôts par tableau (ADR 0026) : une ligne par tableau et par dépôt.
ALTER TABLE github_issues ADD COLUMN repo_id BIGINT;
UPDATE github_issues i SET repo_id = b.repo_id FROM github_boards b WHERE b.board_id = i.board_id;
ALTER TABLE github_issues ALTER COLUMN repo_id SET NOT NULL, DROP CONSTRAINT github_issues_board_id_fkey, DROP CONSTRAINT github_issues_pkey;
ALTER TABLE github_boards DROP CONSTRAINT github_boards_pkey, ADD PRIMARY KEY (board_id, repo_id);
ALTER TABLE github_issues ADD PRIMARY KEY (board_id, repo_id, number), ADD FOREIGN KEY (board_id, repo_id) REFERENCES github_boards(board_id, repo_id) ON DELETE CASCADE;
