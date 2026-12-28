import 'server-only';
import type { Db } from '#src/server/db/client.ts';

export type NewIssueReport = {
  readonly projectId: string;
  readonly repository: string;
  readonly title: string;
  readonly githubIssueUrl: string;
  readonly imageKey: string | null;
  readonly videoKey: string | null;
  readonly reportedBy: string;
};

export async function insertIssueReport(db: Db, values: NewIssueReport): Promise<string> {
  const { id } = await db.insertInto('issueReports').values(values).returning('id').executeTakeFirstOrThrow();
  return id;
}

/** BR-63: whether a report names this R2 key (only those are served). */
export async function isReportedMedia(db: Db, key: string): Promise<boolean> {
  const row = await db
    .selectFrom('issueReports')
    .select('id')
    .where((eb) => eb.or([eb('imageKey', '=', key), eb('videoKey', '=', key)]))
    .executeTakeFirst();
  return row !== undefined;
}
