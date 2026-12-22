import 'server-only';
import type { Db } from '#src/server/db/client.ts';
import { isFromGithub } from '#src/server/repositories/github-sync.ts';
import { conflict, type ServiceError } from './errors.ts';

/** BR-53: the message for any attempt to change a row copied from GitHub. */
export const fromGithubMessage = 'This comes from GitHub. Change it there; the next sync brings the change here.';

/** BR-53: a refusal when the row came from GitHub, else null. */
export async function refuseIfFromGithub(
  db: Db,
  table: 'issues' | 'planItems' | 'entries' | 'releases',
  id: string,
): Promise<{ readonly ok: false; readonly error: ServiceError } | null> {
  return (await isFromGithub(db, table, id)) ? conflict(fromGithubMessage) : null;
}
