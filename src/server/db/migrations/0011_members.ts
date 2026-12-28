import { sql, type Kysely } from 'kysely';

/*
 * BR-62: people the owner invited. Each signs in with the GitHub account named here (its
 * numeric id, read from GitHub when invited, so a later change of login keeps access).
 * The owner stays ALLOWED_GITHUB_USER_ID and is not a row. Additive: an older build ignores it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
CREATE TABLE members (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  github_user_id     bigint NOT NULL UNIQUE CHECK (github_user_id > 0),
  github_login       text NOT NULL CHECK (length(github_login) BETWEEN 1 AND 39),
  invited_at         timestamptz NOT NULL DEFAULT now(),
  last_signed_in_at  timestamptz
);
`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE members;`.execute(db);
}
