-- 048_users_team_lead
-- A Storekeeper can lead a team: the people of his team (other Storekeepers) have supervisor_id = him, and he works with their stores as well as his own.
-- One level only: a team lead has no supervisor himself. Additive and nullable.
ALTER TABLE users ADD COLUMN IF NOT EXISTS supervisor_id INT REFERENCES users(id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_supervisor_not_self') THEN
    ALTER TABLE users ADD CONSTRAINT users_supervisor_not_self CHECK (supervisor_id IS NULL OR supervisor_id <> id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_users_supervisor ON users (supervisor_id) WHERE supervisor_id IS NOT NULL;
