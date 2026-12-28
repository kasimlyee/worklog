import { sql, type Kysely } from 'kysely';

/*
 * BR-63: issues reported from Worklog, opened on GitHub. Each row keeps the keys of its image
 * and video in the private R2 bucket; a key is served (to signed-in users) only when a report
 * names it. Additive: an older build ignores the table.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
CREATE TABLE issue_reports (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id        uuid NOT NULL REFERENCES projects (id),
  repository        text NOT NULL CHECK (length(repository) BETWEEN 3 AND 140),
  title             text NOT NULL CHECK (length(title) BETWEEN 1 AND 256),
  github_issue_url  text NOT NULL CHECK (length(github_issue_url) BETWEEN 1 AND 300),
  image_key         text UNIQUE CHECK (length(image_key) BETWEEN 1 AND 200),
  video_key         text UNIQUE CHECK (length(video_key) BETWEEN 1 AND 200),
  reported_by       bigint NOT NULL CHECK (reported_by > 0),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX issue_reports_project_idx ON issue_reports (project_id, created_at DESC);
`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE issue_reports;`.execute(db);
}
