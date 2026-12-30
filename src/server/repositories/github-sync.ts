import 'server-only';
import { sql } from 'kysely';
import type { Db } from '#src/server/db/client.ts';
import type { GithubWaitingItem, IssueStatus, PlanItemStatus, WorkKind } from '#src/server/db/types.ts';
import type { IsoDate } from '#src/server/domain/calendar.ts';
import type { RepoName } from '#src/server/domain/github-work.ts';

/** BR-51: projects that follow a GitHub Project. */
export type LinkedProject = {
  readonly id: string;
  readonly name: string;
  readonly githubOwner: string;
  readonly githubProjectNumber: number;
  readonly githubSince: IsoDate;
};

export async function selectLinkedProjects(db: Db, projectId?: string): Promise<readonly LinkedProject[]> {
  const rows = await db
    .selectFrom('projects')
    .select(['id', 'name', 'githubOwner', 'githubProjectNumber', 'githubSince'])
    .where('archivedAt', 'is', null)
    .where('githubOwner', 'is not', null)
    .$if(projectId !== undefined, (q) => q.where('id', '=', projectId ?? ''))
    .orderBy('name')
    .execute();
  return rows.flatMap((row) =>
    row.githubOwner !== null && row.githubProjectNumber !== null && row.githubSince !== null
      ? [{ id: row.id, name: row.name, githubOwner: row.githubOwner, githubProjectNumber: row.githubProjectNumber, githubSince: row.githubSince }]
      : [],
  );
}

export async function updateProjectGithub(
  db: Db,
  projectId: string,
  values: { readonly githubOwner: string | null; readonly githubProjectNumber: number | null; readonly githubSince: IsoDate | null },
): Promise<boolean> {
  const result = await db.updateTable('projects').set({ ...values, updatedAt: new Date() }).where('id', '=', projectId).executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

export type PersonLogin = { readonly id: string; readonly name: string; readonly githubLogin: string | null };

export async function selectPeopleLogins(db: Db): Promise<readonly PersonLogin[]> {
  return await db.selectFrom('people').select(['id', 'name', 'githubLogin']).orderBy('name').execute();
}

export async function setPersonLogin(db: Db, personId: string, githubLogin: string | null): Promise<boolean> {
  const result = await db.updateTable('people').set({ githubLogin }).where('id', '=', personId).executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

/** BR-52: a person for a login nobody has yet, named by the login (renamed by hand later). */
export async function insertPersonForLogin(db: Db, githubLogin: string): Promise<string> {
  const name = (await db.selectFrom('people').select('id').where('name', '=', githubLogin).executeTakeFirst()) === undefined
    ? githubLogin
    : `${githubLogin} (GitHub)`;
  const { id } = await db.insertInto('people').values({ name, githubLogin }).returning('id').executeTakeFirstOrThrow();
  return id;
}

export type CopiedIssue = {
  readonly id: string;
  readonly projectId: string;
  readonly githubId: string | null;
  readonly status: IssueStatus;
};

/** BR-53: an issue copied from GitHub, or one written by hand that links to it, in any project. */
export async function selectIssueForGithub(db: Db, githubId: string, url: string): Promise<CopiedIssue | undefined> {
  return await db
    .selectFrom('issues')
    .select(['id', 'projectId', 'githubId', 'status'])
    .where((eb) =>
      eb.or([eb('githubId', '=', githubId), eb.and([eb('githubId', 'is', null), eb(eb.fn('lower', ['externalUrl']), '=', url.toLowerCase())])]),
    )
    .orderBy(sql`github_id IS NULL`)
    .orderBy('createdAt')
    .executeTakeFirst();
}

export async function setIssueGithubId(db: Db, issueId: string, githubId: string): Promise<void> {
  await db.updateTable('issues').set({ githubId }).where('id', '=', issueId).execute();
}

/** Issues of a project by their external link (case ignored, as GitHub does), for matching a pull request's named issues. */
export async function selectIssuesByUrl(db: Db, urls: readonly string[]): Promise<readonly { id: string; projectId: string; url: string }[]> {
  if (urls.length === 0) {
    return [];
  }
  const rows = await db
    .selectFrom('issues')
    .select(['id', 'projectId', 'externalUrl'])
    .where((eb) => eb(eb.fn('lower', ['externalUrl']), 'in', urls.map((url) => url.toLowerCase())))
    .orderBy(sql`github_id IS NULL`)
    .execute();
  return rows.flatMap((row) => (row.externalUrl === null ? [] : [{ id: row.id, projectId: row.projectId, url: row.externalUrl }]));
}

export type CopiedPlanItem = { readonly id: string; readonly planId: string; readonly dueDate: IsoDate; readonly status: PlanItemStatus };

export async function selectPlanItemByGithubId(db: Db, githubId: string): Promise<CopiedPlanItem | undefined> {
  return await db.selectFrom('planItems').select(['id', 'planId', 'dueDate', 'status']).where('githubId', '=', githubId).executeTakeFirst();
}

/** Whether the issue already sits in a plan through an item written here. */
export async function hasHandWrittenPlanItem(db: Db, issueId: string): Promise<boolean> {
  const row = await db.selectFrom('planItems').select('id').where('issueId', '=', issueId).where('githubId', 'is', null).executeTakeFirst();
  return row !== undefined;
}

export async function setPlanItemGithub(db: Db, itemId: string, githubId: string, status: PlanItemStatus): Promise<void> {
  await db.updateTable('planItems').set({ githubId, status, updatedAt: new Date() }).where('id', '=', itemId).execute();
}

export async function selectEntryByGithubId(
  db: Db,
  githubId: string,
): Promise<{ readonly id: string; readonly kind: WorkKind | null; readonly linksIssues: boolean; readonly issueCount: number } | undefined> {
  const row = await db
    .selectFrom('entries as e')
    .select(['e.id', 'e.kind'])
    .select((eb) =>
      eb
        .selectFrom('entryIssues as ei')
        .select((count) => count.fn.countAll<string>().as('n'))
        .whereRef('ei.entryId', '=', 'e.id')
        .as('issueCount'),
    )
    .where('e.githubId', '=', githubId)
    .executeTakeFirst();
  if (row === undefined) {
    return undefined;
  }
  const issueCount = Number(row.issueCount ?? 0);
  return { id: row.id, kind: row.kind, linksIssues: issueCount > 0, issueCount };
}

/** BR-58: fills in the kind of an entry copied before kinds were read. */
export async function setEntryKind(db: Db, entryId: string, kind: WorkKind): Promise<void> {
  await db.updateTable('entries').set({ kind }).where('id', '=', entryId).where('kind', 'is', null).execute();
}

/**
 * BR-60: gives a copied entry the notes it lacked. An entry that fixes one issue takes them on its
 * issue link, only where all three are empty; one that fixes none or several takes the new text,
 * only while its text is still the bare title (one line). True when something changed.
 */
export async function fillEntryNotes(
  db: Db,
  entryId: string,
  notesOnIssue: boolean,
  notes: { readonly summary: string; readonly cause: string; readonly fix: string },
  description: string,
): Promise<boolean> {
  if (notesOnIssue) {
    const result = await db
      .updateTable('entryIssues')
      .set({ summary: notes.summary, cause: notes.cause, fix: notes.fix })
      .where('entryId', '=', entryId)
      .where('summary', '=', '')
      .where('cause', '=', '')
      .where('fix', '=', '')
      .executeTakeFirst();
    return result.numUpdatedRows > 0n;
  }
  const result = await db
    .updateTable('entries')
    .set({ description, updatedAt: new Date() })
    .where('id', '=', entryId)
    .where('description', 'not like', '%\n%')
    .where('description', '<>', description)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

export async function setEntryGithubId(db: Db, entryId: string, githubId: string): Promise<void> {
  await db.updateTable('entries').set({ githubId }).where('id', '=', entryId).execute();
}

/** BR-53: whether a row came from GitHub (and so is read-only here). */
export async function isFromGithub(db: Db, table: 'issues' | 'planItems' | 'entries' | 'releases', id: string): Promise<boolean> {
  const row = await db.selectFrom(table).select('githubId').where('id', '=', id).executeTakeFirst();
  return row !== undefined && row.githubId !== null;
}

export async function insertSyncRun(db: Db, projectId: string): Promise<string> {
  const { id } = await db.insertInto('githubSyncRuns').values({ projectId }).returning('id').executeTakeFirstOrThrow();
  return id;
}

export async function finishSyncRun(
  db: Db,
  runId: string,
  values: {
    readonly outcome: 'ok' | 'failed';
    readonly counts: Readonly<Record<string, number>>;
    readonly waiting: readonly GithubWaitingItem[];
    readonly error: string | null;
  },
): Promise<void> {
  await db
    .updateTable('githubSyncRuns')
    .set({
      outcome: values.outcome,
      counts: JSON.stringify(values.counts),
      waiting: JSON.stringify(values.waiting),
      error: values.error,
      finishedAt: new Date(),
    })
    .where('id', '=', runId)
    .execute();
}

export type SyncRunRow = {
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly outcome: 'ok' | 'failed' | null;
  readonly counts: Record<string, number>;
  readonly waiting: readonly GithubWaitingItem[];
  readonly error: string | null;
};

export async function selectLatestSyncRun(db: Db, projectId: string): Promise<SyncRunRow | undefined> {
  return await db
    .selectFrom('githubSyncRuns')
    .select(['startedAt', 'finishedAt', 'outcome', 'counts', 'waiting', 'error'])
    .where('projectId', '=', projectId)
    .orderBy('startedAt', 'desc')
    .limit(1)
    .executeTakeFirst();
}

export async function selectIssueDates(db: Db, issueId: string): Promise<{ readonly assignedOn: IsoDate; readonly deadline: IsoDate }> {
  return await db.selectFrom('issues').select(['assignedOn', 'deadline']).where('id', '=', issueId).executeTakeFirstOrThrow();
}

export async function selectIssueAssigneeIds(db: Db, issueId: string): Promise<string[]> {
  const rows = await db.selectFrom('issueAssignees').select('personId').where('issueId', '=', issueId).execute();
  return rows.map((row) => row.personId);
}

export async function selectPlanItemAssigneeIds(db: Db, itemId: string): Promise<string[]> {
  const rows = await db.selectFrom('planItemAssignees').select('personId').where('planItemId', '=', itemId).execute();
  return rows.map((row) => row.personId);
}

/** The GitHub logins of the people on these issues. */
export async function selectIssueAssigneeLogins(db: Db, issueIds: readonly string[]): Promise<string[]> {
  if (issueIds.length === 0) {
    return [];
  }
  const rows = await db
    .selectFrom('issueAssignees as ia')
    .innerJoin('people as p', 'p.id', 'ia.personId')
    .select('p.githubLogin')
    .where('ia.issueId', 'in', issueIds)
    .execute();
  return rows.flatMap((row) => (row.githubLogin === null ? [] : [row.githubLogin]));
}

export async function selectIssueArea(db: Db, issueId: string): Promise<string | null> {
  const row = await db.selectFrom('issues').select('areaId').where('id', '=', issueId).executeTakeFirst();
  return row?.areaId ?? null;
}

/** Rows in the project that did not come from GitHub: hand-written work, notes, releases. */
export async function countHandWrittenRows(db: Db, projectId: string): Promise<number> {
  const counts = await Promise.all([
    db.selectFrom('issues').select((eb) => eb.fn.countAll<string>().as('n')).where('projectId', '=', projectId).where('githubId', 'is', null).executeTakeFirstOrThrow(),
    db.selectFrom('entries').select((eb) => eb.fn.countAll<string>().as('n')).where('projectId', '=', projectId).where('githubId', 'is', null).executeTakeFirstOrThrow(),
    db.selectFrom('planItems').select((eb) => eb.fn.countAll<string>().as('n')).where('projectId', '=', projectId).where('githubId', 'is', null).executeTakeFirstOrThrow(),
    db.selectFrom('notes').select((eb) => eb.fn.countAll<string>().as('n')).where('projectId', '=', projectId).executeTakeFirstOrThrow(),
    db.selectFrom('reportNotes').select((eb) => eb.fn.countAll<string>().as('n')).where('projectId', '=', projectId).executeTakeFirstOrThrow(),
    db.selectFrom('releases').select((eb) => eb.fn.countAll<string>().as('n')).where('projectId', '=', projectId).executeTakeFirstOrThrow(),
  ]);
  return counts.reduce((sum, row) => sum + Number(row.n), 0);
}

export type RemovedCopies = { readonly entries: number; readonly planItems: number; readonly plans: number; readonly issues: number; readonly pullRequests: number };

/** Deletes every log entry, plan item, plan, issue and pull request of the project. Links go with them. */
export async function deleteProjectWork(db: Db, projectId: string): Promise<RemovedCopies> {
  const entries = await db.deleteFrom('entries').where('projectId', '=', projectId).executeTakeFirst();
  const planItems = await db.deleteFrom('planItems').where('projectId', '=', projectId).executeTakeFirst();
  const plans = await db.deleteFrom('plans').where('projectId', '=', projectId).executeTakeFirst();
  const issues = await db.deleteFrom('issues').where('projectId', '=', projectId).executeTakeFirst();
  const pullRequests = await db.deleteFrom('pullRequests').where('projectId', '=', projectId).executeTakeFirst();
  return {
    entries: Number(entries.numDeletedRows),
    planItems: Number(planItems.numDeletedRows),
    plans: Number(plans.numDeletedRows),
    issues: Number(issues.numDeletedRows),
    pullRequests: Number(pullRequests.numDeletedRows),
  };
}

/** BR-59: a release copied from GitHub, by its GitHub id. */
export async function selectReleaseByGithubId(db: Db, githubId: string): Promise<{ readonly id: string; readonly projectId: string } | undefined> {
  return await db.selectFrom('releases').select(['id', 'projectId']).where('githubId', '=', githubId).executeTakeFirst();
}

export async function setReleaseGithub(db: Db, releaseId: string, githubId: string, repository: string): Promise<void> {
  await db.updateTable('releases').set({ githubId, repository }).where('id', '=', releaseId).execute();
}

/** The project's pull request rows for these numbers in one repository. */
export async function selectPullRequestIdsByNumbers(
  db: Db,
  projectId: string,
  ref: { readonly owner: string; readonly repo: string },
  numbers: readonly number[],
): Promise<string[]> {
  if (numbers.length === 0) {
    return [];
  }
  const rows = await db
    .selectFrom('pullRequests')
    .select('id')
    .where('projectId', '=', projectId)
    .where((eb) => eb(eb.fn('lower', ['owner']), '=', ref.owner.toLowerCase()))
    .where((eb) => eb(eb.fn('lower', ['repo']), '=', ref.repo.toLowerCase()))
    .where('number', 'in', numbers)
    .execute();
  return rows.map((row) => row.id);
}

const issueLink = String.raw`^https://github\.com/[^/]+/[^/]+/issues/[0-9]+$`;

/** BR-61: the repositories of one organisation that notd's pull requests, issue links and releases name. */
export async function selectStoredRepositories(db: Db, owner: string): Promise<readonly RepoName[]> {
  const result = await sql<RepoName>`
    SELECT owner, repo FROM pull_requests WHERE lower(owner) = ${owner.toLowerCase()}
    UNION
    SELECT split_part(external_url, '/', 4), split_part(external_url, '/', 5) FROM issues
      WHERE external_url ~* ${issueLink} AND lower(split_part(external_url, '/', 4)) = ${owner.toLowerCase()}
    UNION
    SELECT split_part(repository, '/', 1), split_part(repository, '/', 2) FROM releases
      WHERE repository IS NOT NULL AND lower(split_part(repository, '/', 1)) = ${owner.toLowerCase()}`.execute(db);
  return result.rows;
}

export type RenamedRows = { readonly pullRequests: number; readonly issues: number; readonly releases: number };

const isRepo = (name: RepoName) => sql<boolean>`lower(owner) = ${name.owner.toLowerCase()} AND lower(repo) = ${name.repo.toLowerCase()}`;

/**
 * BR-61: notd's rows under a repository's old name take its current one. A pull request that
 * is already here under the new name keeps that row: the old row's links move to it.
 */
export async function renameRepository(db: Db, { from, to }: { readonly from: RepoName; readonly to: RepoName }): Promise<RenamedRows> {
  const twins = await db
    .selectFrom('pullRequests as o')
    .innerJoin('pullRequests as n', (join) =>
      join.onRef('n.projectId', '=', 'o.projectId').onRef('n.number', '=', 'o.number').on(sql<boolean>`lower(n.owner) = ${to.owner.toLowerCase()} AND lower(n.repo) = ${to.repo.toLowerCase()}`),
    )
    .select(['o.id as oldId', 'n.id as newId'])
    .where(sql<boolean>`lower(o.owner) = ${from.owner.toLowerCase()} AND lower(o.repo) = ${from.repo.toLowerCase()}`)
    .execute();
  for (const { oldId, newId } of twins) {
    await db.deleteFrom('entryPullRequests').where('pullRequestId', '=', oldId)
      .where('entryId', 'in', db.selectFrom('entryPullRequests').select('entryId').where('pullRequestId', '=', newId))
      .execute();
    await db.updateTable('entryPullRequests').set({ pullRequestId: newId }).where('pullRequestId', '=', oldId).execute();
    await db.deleteFrom('releasePullRequests').where('pullRequestId', '=', oldId)
      .where('releaseId', 'in', db.selectFrom('releasePullRequests').select('releaseId').where('pullRequestId', '=', newId))
      .execute();
    await db.updateTable('releasePullRequests').set({ pullRequestId: newId }).where('pullRequestId', '=', oldId).execute();
    await db.updateTable('entries').set({ pullRequestId: newId }).where('pullRequestId', '=', oldId).execute();
    await db.updateTable('notes').set({ pullRequestId: newId }).where('pullRequestId', '=', oldId).execute();
    await db.updateTable('issues').set({ resolvedByPrId: newId }).where('resolvedByPrId', '=', oldId).execute();
    await db.deleteFrom('pullRequests').where('id', '=', oldId).execute();
  }
  const pullRequests = await db.updateTable('pullRequests').set({ owner: to.owner, repo: to.repo }).where(isRepo(from)).executeTakeFirst();
  const issues = await db
    .updateTable('issues')
    .set({
      externalUrl: sql<string>`${`https://github.com/${to.owner}/${to.repo}/issues/`} || split_part(external_url, '/', 7)`,
      updatedAt: new Date(),
    })
    .where(sql<boolean>`external_url ~* ${issueLink}`)
    .where(sql<boolean>`lower(split_part(external_url, '/', 4)) = ${from.owner.toLowerCase()} AND lower(split_part(external_url, '/', 5)) = ${from.repo.toLowerCase()}`)
    .executeTakeFirst();
  const releases = await db
    .updateTable('releases')
    .set({ repository: `${to.owner}/${to.repo}` })
    .where(sql<boolean>`lower(repository) = ${`${from.owner}/${from.repo}`.toLowerCase()}`)
    .executeTakeFirst();
  return {
    pullRequests: twins.length + Number(pullRequests.numUpdatedRows),
    issues: Number(issues.numUpdatedRows),
    releases: Number(releases.numUpdatedRows),
  };
}

/** A copied pull request's entry that fixes several issues, with each issue link's notes. */
export type MultiIssueEntry = {
  readonly id: string;
  readonly workDate: IsoDate;
  readonly description: string;
  readonly links: readonly { readonly issueId: string; readonly summary: string; readonly cause: string; readonly fix: string }[];
};

/** BR-60 repair: copied pull request entries that fix several issues and carry notes on their links. */
export async function selectMultiIssueEntriesWithLinkNotes(db: Db, projectId: string): Promise<readonly MultiIssueEntry[]> {
  const entries = await db
    .selectFrom('entries as e')
    .innerJoin('entryIssues as ei', 'ei.entryId', 'e.id')
    .select(['e.id', 'e.workDate', 'e.description'])
    .where('e.projectId', '=', projectId)
    .where('e.githubId', 'is not', null)
    .where('e.githubId', 'not like', 'closed:%')
    .groupBy(['e.id', 'e.workDate', 'e.description'])
    .having((eb) => eb.fn.countAll(), '>', 1)
    .having((eb) => eb.fn.countAll().filterWhere((w) => w.or([w('ei.summary', '<>', ''), w('ei.cause', '<>', ''), w('ei.fix', '<>', '')])), '>', 0)
    .orderBy('e.workDate')
    .execute();
  if (entries.length === 0) {
    return [];
  }
  const links = await db
    .selectFrom('entryIssues')
    .select(['entryId', 'issueId', 'summary', 'cause', 'fix'])
    .where(
      'entryId',
      'in',
      entries.map((entry) => entry.id),
    )
    .execute();
  return entries.map((entry) => ({
    id: entry.id,
    workDate: entry.workDate,
    description: entry.description,
    links: links.filter((link) => link.entryId === entry.id).map(({ issueId, summary, cause, fix }) => ({ issueId, summary, cause, fix })),
  }));
}

/** BR-60 repair: the entry's notes move from its issue links into its text. */
export async function moveLinkNotesToEntry(db: Db, entryId: string, description: string): Promise<void> {
  await db.updateTable('entries').set({ description, updatedAt: new Date() }).where('id', '=', entryId).execute();
  await db.updateTable('entryIssues').set({ summary: '', cause: '', fix: '' }).where('entryId', '=', entryId).execute();
}

/** A "Closed on GitHub" entry whose issue a copied pull request's entry also fixes. */
export type ClosedEntryFixedByPr = {
  readonly entryId: string;
  readonly workDate: IsoDate;
  readonly description: string;
  readonly issueId: string;
  readonly pullRequestId: string | null;
};

/**
 * BR-55: "Closed on GitHub" entries (BR-55, written by the sync) for issues that a copied pull
 * request's entry fixes too; limited to `issueIds` when given.
 */
export async function selectClosedEntriesFixedByPullRequests(db: Db, projectId: string, issueIds?: readonly string[]): Promise<readonly ClosedEntryFixedByPr[]> {
  if (issueIds?.length === 0) {
    return [];
  }
  let query = db
    .selectFrom('entries as c')
    .innerJoin('entryIssues as ci', 'ci.entryId', 'c.id')
    .innerJoin('entryIssues as pi', (join) => join.onRef('pi.issueId', '=', 'ci.issueId').on('pi.resolves', '=', true))
    .innerJoin('entries as p', (join) => join.onRef('p.id', '=', 'pi.entryId').on('p.githubId', 'is not', null).on('p.githubId', 'not like', 'closed:%'))
    .leftJoin('entryPullRequests as epr', 'epr.entryId', 'p.id')
    .select(['c.id as entryId', 'c.workDate', 'c.description', 'ci.issueId'])
    // min() takes no uuid: any one of the entry's pull requests will do.
    .select(sql<string | null>`min(epr.pull_request_id::text)`.as('pullRequestId'))
    .where('c.projectId', '=', projectId)
    .where('c.githubId', 'like', 'closed:%')
    .groupBy(['c.id', 'c.workDate', 'c.description', 'ci.issueId'])
    .orderBy('c.workDate');
  if (issueIds !== undefined) {
    query = query.where('ci.issueId', 'in', issueIds);
  }
  return await query.execute();
}

/** BR-55: drops a "Closed on GitHub" entry a pull request's entry replaces; the issue is credited to that pull request. */
export async function replaceClosedEntryWithPullRequest(db: Db, projectId: string, closed: ClosedEntryFixedByPr): Promise<void> {
  await db.deleteFrom('entries').where('id', '=', closed.entryId).where('projectId', '=', projectId).where('githubId', 'like', 'closed:%').execute();
  if (closed.pullRequestId !== null) {
    await db
      .updateTable('issues')
      .set({ resolvedByPrId: closed.pullRequestId, updatedAt: new Date() })
      .where('id', '=', closed.issueId)
      .where('projectId', '=', projectId)
      .where('resolvedByPrId', 'is', null)
      .execute();
  }
}
