import 'server-only';
import type { Db } from '#src/server/db/client.ts';
import type { MediaKind } from '#src/server/domain/issue-report.ts';

export type NewIssueReport = {
  readonly projectId: string;
  readonly repository: string;
  readonly title: string;
  readonly githubIssueUrl: string;
  readonly reportedBy: string;
  /** In the order they were attached. */
  readonly media: readonly { readonly kind: MediaKind; readonly key: string }[];
};

export async function insertIssueReport(db: Db, values: NewIssueReport): Promise<string> {
  const { media, ...report } = values;
  const first = (kind: MediaKind): string | null => media.find((file) => file.kind === kind)?.key ?? null;
  return await db.transaction().execute(async (trx) => {
    // The first image and video also go in the old columns, which an older build serves.
    const { id } = await trx
      .insertInto('issueReports')
      .values({ ...report, imageKey: first('image'), videoKey: first('video') })
      .returning('id')
      .executeTakeFirstOrThrow();
    const positions: Record<MediaKind, number> = { image: 0, video: 0 };
    const rows = media.map((file) => ({ key: file.key, reportId: id, kind: file.kind, position: positions[file.kind]++ }));
    if (rows.length > 0) {
      await trx.insertInto('issueReportMedia').values(rows).execute();
    }
    return id;
  });
}

/** BR-63: whether a report names this R2 key (only those are served). */
export async function isReportedMedia(db: Db, key: string): Promise<boolean> {
  const listed = await db.selectFrom('issueReportMedia').select('key').where('key', '=', key).executeTakeFirst();
  if (listed !== undefined) {
    return true;
  }
  // A report an older build wrote (after a rollback) has its files only in the old columns.
  const old = await db
    .selectFrom('issueReports')
    .select('id')
    .where((eb) => eb.or([eb('imageKey', '=', key), eb('videoKey', '=', key)]))
    .executeTakeFirst();
  return old !== undefined;
}
