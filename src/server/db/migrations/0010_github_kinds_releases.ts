import { sql, type Kysely } from 'kysely';

/*
 * BR-58, BR-59: what kind of work a copied issue or log entry is (the GitHub issue type,
 * or the pull request title's Conventional Commit type), and releases copied from GitHub
 * (their GitHub id and repository; read-only here). Additive: an older build ignores them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
ALTER TABLE issues  ADD COLUMN kind text CHECK (kind IN ('bug', 'feature', 'task'));
ALTER TABLE entries ADD COLUMN kind text CHECK (kind IN ('bug', 'feature', 'task'));
ALTER TABLE releases
  ADD COLUMN github_id  text UNIQUE CHECK (length(github_id) BETWEEN 1 AND 100),
  ADD COLUMN repository text CHECK (length(repository) BETWEEN 1 AND 200),
  ADD CONSTRAINT releases_github_repository CHECK ((github_id IS NULL) = (repository IS NULL));
`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
ALTER TABLE releases
  DROP CONSTRAINT releases_github_repository,
  DROP COLUMN repository,
  DROP COLUMN github_id;
ALTER TABLE entries DROP COLUMN kind;
ALTER TABLE issues  DROP COLUMN kind;
`.execute(db);
}
