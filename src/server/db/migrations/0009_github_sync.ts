import { sql, type Kysely } from 'kysely';

/*
 * BR-51…BR-56: GitHub holds the work; notd copies it. A project can follow one GitHub
 * Project; people carry their GitHub login; copied issues, plan items and log entries keep
 * the GitHub id they came from (and are read-only); each sync run is recorded. Additive:
 * an older build ignores the new columns.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
ALTER TABLE projects
  ADD COLUMN github_owner          text CHECK (github_owner ~ '^[A-Za-z0-9-]{1,39}$'),
  ADD COLUMN github_project_number integer CHECK (github_project_number > 0),
  ADD COLUMN github_since          date,
  ADD CONSTRAINT projects_github_complete CHECK (
    (github_owner IS NULL) = (github_project_number IS NULL)
    AND (github_owner IS NULL) = (github_since IS NULL)),
  ADD CONSTRAINT projects_github_project_unique UNIQUE (github_owner, github_project_number);

ALTER TABLE people ADD COLUMN github_login text CHECK (github_login ~ '^[A-Za-z0-9-]{1,39}$');
CREATE UNIQUE INDEX people_github_login_unique ON people (lower(github_login));

ALTER TABLE issues     ADD COLUMN github_id text UNIQUE CHECK (length(github_id) BETWEEN 1 AND 100);
ALTER TABLE plan_items ADD COLUMN github_id text UNIQUE CHECK (length(github_id) BETWEEN 1 AND 100);
ALTER TABLE entries    ADD COLUMN github_id text UNIQUE CHECK (length(github_id) BETWEEN 1 AND 200);

CREATE TABLE github_sync_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES projects (id),
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  outcome      text CHECK (outcome IN ('ok', 'failed')),
  counts       jsonb NOT NULL DEFAULT '{}',
  waiting      jsonb NOT NULL DEFAULT '[]',
  error        text CHECK (length(error) <= 1000)
);
CREATE INDEX github_sync_runs_project_idx ON github_sync_runs (project_id, started_at DESC);
`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
DROP TABLE github_sync_runs;
ALTER TABLE entries    DROP COLUMN github_id;
ALTER TABLE plan_items DROP COLUMN github_id;
ALTER TABLE issues     DROP COLUMN github_id;
DROP INDEX people_github_login_unique;
ALTER TABLE people DROP COLUMN github_login;
ALTER TABLE projects
  DROP CONSTRAINT projects_github_project_unique,
  DROP CONSTRAINT projects_github_complete,
  DROP COLUMN github_since,
  DROP COLUMN github_project_number,
  DROP COLUMN github_owner;
`.execute(db);
}
