import { describe, expect, it } from 'vitest';
import { err, ok } from '#src/lib/result.ts';
import { isoDate, type IsoDate } from '#src/server/domain/calendar.ts';
import type { GitHubIssue, GitHubPullRequest, GitHubRelease, ProjectFields, RepoName } from '#src/server/domain/github-work.ts';
import type { WorkClient } from '#src/server/github/work.ts';
import { aPerson, aPlanItem, aProject, aPullRequest, aRelease, anEntry, anIssue } from '#tests/fixtures/builders.ts';
import { prDeps } from '#tests/fixtures/github.ts';
import { testDb } from '#tests/setup/test-db.ts';
import { createEntry, deleteEntry } from './entries.ts';
import { deleteRelease, updateRelease } from './releases.ts';
import { fromGithubMessage } from './github-rows.ts';
import { getGithubSettings, linkGithubProject, removeClosedEntriesFixedByPullRequests, removeGithubCopies, repairRepeatedPullRequestNotes, syncProject, type SyncDeps } from './github-sync.ts';
import { deleteIssue, setIssueStatus, updateIssue } from './issues.ts';
import { setPlanItemStatus } from './plans.ts';

const since = isoDate('2026-12-18');
const noFields: ProjectFields = { status: null, area: null, priority: null, startDate: null, targetDate: null, week: null };

let counter = 0;
function anIssueOnGithub(overrides: Partial<GitHubIssue> = {}): GitHubIssue {
  counter += 1;
  return {
    id: `I_${String(counter)}`,
    url: `https://github.com/acme/app/issues/${String(counter)}`,
    owner: 'acme',
    repo: 'app',
    number: counter,
    title: `Issue ${String(counter)}`,
    body: 'What is wrong.\n\nMore.',
    open: true,
    createdAt: '2026-12-21T07:00:00Z',
    closedAt: null,
    assignees: ['ali-dev'],
    type: null,
    fields: { ...noFields, area: 'FE', week: isoDate('2026-12-21') },
    ...overrides,
  };
}

function aMergedPr(overrides: Partial<GitHubPullRequest> = {}): GitHubPullRequest {
  counter += 1;
  return {
    id: `PR_${String(counter)}`,
    url: `https://github.com/acme/app/pull/${String(counter)}`,
    owner: 'acme',
    repo: 'app',
    number: counter,
    title: `Change ${String(counter)}`,
    body: '',
    author: 'ali-dev',
    mergedAt: '2026-12-22T09:00:00Z',
    headRef: 'fix/thing',
    linkedIssueUrls: [],
    ...overrides,
  };
}

/** `renamed`: repositories GitHub answers with another name (lower-case keys); `lookups` records each name asked. */
function fakeWork(
  issues: readonly GitHubIssue[],
  pulls: readonly GitHubPullRequest[] = [],
  releases: readonly GitHubRelease[] = [],
  renamed: Readonly<Record<string, RepoName>> = {},
  lookups: string[] = [],
): WorkClient {
  return {
    fetchProjectRepositories: () => Promise.resolve(ok([{ owner: 'acme', repo: 'app' }])),
    setItemFields: () => Promise.resolve(ok([])),
    fetchIssue: () => Promise.resolve(ok(null)),
    transferIssue: () => Promise.resolve(err('forbidden')),
    findProjectItem: () => Promise.resolve(ok(null)),
    fetchRepository: (owner: string, repo: string) => {
      lookups.push(`${owner}/${repo}`);
      return Promise.resolve(ok(renamed[`${owner}/${repo}`.toLowerCase()] ?? { owner, repo }));
    },
    fetchReleases: (_owner: string, _repo: string, from: IsoDate) =>
      Promise.resolve(ok(releases.filter((release) => release.publishedAt.slice(0, 10) >= from))),
    fetchProject: () => Promise.resolve(ok({ title: 'App', repositories: [{ owner: 'acme', repo: 'app' }], issues })),
    fetchMergedPullRequests: (_owner: string, _repo: string, from: IsoDate) =>
      Promise.resolve(ok(pulls.filter((pr) => pr.mergedAt.slice(0, 10) >= from))),
  };
}

const deps = (work: WorkClient): SyncDeps => ({ db: testDb(), work, timeZone: 'Africa/Kampala', now: () => new Date('2026-12-22T10:00:00Z') });

async function linkedProject() {
  const project = await aProject(testDb(), { githubOwner: 'acme', githubProjectNumber: 3, githubSince: since });
  await aPerson(testDb(), { name: 'Ali', githubLogin: 'ali-dev' });
  return { id: project.id, name: project.name, githubOwner: 'acme', githubProjectNumber: 3, githubSince: since };
}

const issueRow = async (githubId: string) =>
  await testDb().selectFrom('issues').selectAll().where('githubId', '=', githubId).executeTakeFirst();

describe('github sync', () => {
  it('BR-53, BR-54: copies open issues that have an assignee and a date, and lists the rest as waiting', async () => {
    const project = await linkedProject();
    const ready = anIssueOnGithub({ fields: { ...noFields, area: 'FE', priority: 'High', week: isoDate('2026-12-21'), targetDate: isoDate('2026-12-23') } });
    const unassigned = anIssueOnGithub({ assignees: [] });
    const undated = anIssueOnGithub({ fields: noFields });

    const result = await syncProject(deps(fakeWork([ready, unassigned, undated])), project);

    expect(result.ok && result.value.counts).toMatchObject({ issuesAdded: 1, planItemsAdded: 1, waiting: 2 });
    expect(result.ok && result.value.waiting.map((item) => item.missing)).toEqual([['an assignee'], ['a Target date or Week']]);
    const issue = await issueRow(ready.id);
    expect(issue).toMatchObject({
      title: ready.title, description: 'What is wrong.', priority: 'high', externalUrl: ready.url,
      assignedOn: '2026-12-21', deadline: '2026-12-23', status: 'open',
    });
    const item = await testDb()
      .selectFrom('planItems as pi')
      .innerJoin('plans as p', 'p.id', 'pi.planId')
      .select(['p.horizon', 'p.periodStart', 'pi.dueDate', 'pi.issueId', 'pi.status'])
      .where('pi.githubId', '=', ready.id)
      .executeTakeFirstOrThrow();
    expect(item).toEqual({ horizon: 'week', periodStart: '2026-12-21', dueDate: '2026-12-23', issueId: issue?.id, status: 'planned' });
    expect((await getGithubSettings(testDb(), project.id))?.lastRun).toMatchObject({ outcome: 'ok', counts: { issuesAdded: 1 } });
  });

  it('BR-55: a merged pull request becomes a log entry that fixes the issues it names, finishing their plan items', async () => {
    const project = await linkedProject();
    const issue = anIssueOnGithub();
    const pr = aMergedPr({ title: 'Retry uploads', body: `Fixes #${String(issue.number)}\n\n**Issue:** uploads stall\n**Cause:** no retry\n**Fix:** retry` });

    await syncProject(deps(fakeWork([issue], [pr])), project);

    const row = await issueRow(issue.id);
    expect(row).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-22' });
    const entry = await testDb().selectFrom('entries').selectAll().where('githubId', '=', pr.id).executeTakeFirstOrThrow();
    expect(entry).toMatchObject({ workDate: '2026-12-22', description: 'Retry uploads' });
    const link = await testDb().selectFrom('entryIssues').selectAll().where('entryId', '=', entry.id).executeTakeFirstOrThrow();
    expect(link).toMatchObject({ issueId: row?.id, summary: 'uploads stall', cause: 'no retry', fix: 'retry', resolves: true });
    const item = await testDb().selectFrom('planItems').select(['status', 'completedOn']).where('githubId', '=', issue.id).executeTakeFirstOrThrow();
    expect(item).toEqual({ status: 'done', completedOn: '2026-12-22' });
  });

  it('BR-55: a pull request linked to no issue is logged as its own work, with its notes; releases and old merges are not', async () => {
    const project = await linkedProject();
    const work = aMergedPr({ title: 'Bump timeouts', body: '**Fix:** raise to 30s' });
    const release = aMergedPr({ headRef: 'dev' });
    const old = aMergedPr({ mergedAt: '2026-12-10T09:00:00Z' });

    const result = await syncProject(deps(fakeWork([], [work, release, old])), project);

    expect(result.ok && result.value.counts.entriesAdded).toBe(1);
    const entry = await testDb().selectFrom('entries').select('description').where('githubId', '=', work.id).executeTakeFirstOrThrow();
    expect(entry.description).toBe('Bump timeouts\nFix: raise to 30s');
  });

  it('BR-53: adopts an issue written by hand that links to the GitHub issue, instead of copying it twice', async () => {
    const project = await linkedProject();
    const github = anIssueOnGithub();
    const handWritten = await anIssue(testDb(), project.id, { externalUrl: github.url });

    await syncProject(deps(fakeWork([github])), project);

    const rows = await testDb().selectFrom('issues').select(['id', 'githubId']).where('externalUrl', '=', github.url).execute();
    expect(rows).toEqual([{ id: handWritten.id, githubId: github.id }]);
  });

  it('BR-53, BR-55: a hand-written issue finished on GitHub before the first day is closed on its day, without a new plan item', async () => {
    const project = await linkedProject();
    const github = anIssueOnGithub({ open: false, closedAt: '2026-12-10T12:00:00Z', fields: { ...noFields, week: isoDate('2026-12-07') } });
    const handWritten = await anIssue(testDb(), project.id, { externalUrl: github.url });
    const ali = await testDb().selectFrom('people').select('id').where('githubLogin', '=', 'ali-dev').executeTakeFirstOrThrow();
    await testDb().insertInto('issueAssignees').values({ issueId: handWritten.id, personId: ali.id }).execute();

    await syncProject(deps(fakeWork([github])), project);

    expect(await issueRow(github.id)).toMatchObject({ id: handWritten.id, status: 'resolved', resolvedOn: '2026-12-10' });
    expect(await testDb().selectFrom('planItems').select('id').where('githubId', '=', github.id).execute()).toEqual([]);
  });

  it('BR-53: an issue already planned by hand gets no second plan item, and an earlier copy is removed', async () => {
    const project = await linkedProject();
    const github = anIssueOnGithub({ fields: { ...noFields, week: isoDate('2026-12-21') } });
    const handWritten = await anIssue(testDb(), project.id, { externalUrl: github.url });
    await syncProject(deps(fakeWork([github])), project);
    expect(await testDb().selectFrom('planItems').select('id').where('githubId', '=', github.id).execute()).toHaveLength(1);

    const plan = await testDb().selectFrom('plans').select(['id', 'projectId', 'periodStart']).where('projectId', '=', project.id).executeTakeFirstOrThrow();
    await aPlanItem(testDb(), plan, { issueId: handWritten.id });
    await syncProject(deps(fakeWork([github])), project);

    expect(await testDb().selectFrom('planItems').select('id').where('githubId', '=', github.id).execute()).toEqual([]);
    expect(await testDb().selectFrom('planItems').select('id').where('issueId', '=', handWritten.id).execute()).toHaveLength(1);
  });

  it('BR-53: a plan item for an issue that already closed is done on the day it closed, even when it closed in an earlier run', async () => {
    const project = await linkedProject();
    const closed = anIssueOnGithub({ open: false, closedAt: '2026-12-21T15:00:00Z', fields: noFields });
    const fresh = anIssueOnGithub({ open: false, closedAt: '2026-12-22T08:00:00Z', fields: { ...noFields, week: isoDate('2026-12-21') } });
    await syncProject(deps(fakeWork([closed])), project);
    await testDb().updateTable('issues').set({ deadline: '2026-12-25' }).where('githubId', '=', closed.id).execute();
    expect(await issueRow(closed.id)).toMatchObject({ status: 'resolved' });

    await syncProject(deps(fakeWork([{ ...closed, fields: { ...noFields, week: isoDate('2026-12-21') } }, fresh])), project);

    const items = await testDb().selectFrom('planItems').select(['githubId', 'status', 'completedOn']).where('githubId', 'in', [closed.id, fresh.id]).orderBy('githubId').execute();
    expect(items).toEqual([
      { githubId: closed.id, status: 'done', completedOn: '2026-12-21' },
      { githubId: fresh.id, status: 'done', completedOn: '2026-12-22' },
    ]);
  });

  it('BR-55: an issue closed on GitHub without a pull request is closed here on the day it closed', async () => {
    const project = await linkedProject();
    const open = anIssueOnGithub();
    await syncProject(deps(fakeWork([open])), project);

    await syncProject(deps(fakeWork([{ ...open, open: false, closedAt: '2026-12-22T15:00:00Z' }])), project);

    expect(await issueRow(open.id)).toMatchObject({ status: 'resolved', resolvedOn: '2026-12-22' });
    const entry = await testDb().selectFrom('entries').select('description').where('githubId', '=', `closed:${open.id}`).executeTakeFirstOrThrow();
    expect(entry.description).toBe(`Closed on GitHub: ${open.title}`);
  });

  it('BR-55: a pull request seen after its issue closed replaces the "Closed on GitHub" entry, so the issue is closed once', async () => {
    const project = await linkedProject();
    const issue = anIssueOnGithub();
    const closed = { ...issue, open: false, closedAt: '2026-12-22T09:01:00Z' };
    const pr = aMergedPr({ body: `Closes #${String(issue.number)}` });
    await syncProject(deps(fakeWork([issue])), project);
    // GitHub showed the issue closed before it listed the merged pull request.
    await syncProject(deps(fakeWork([closed])), project);
    expect(await testDb().selectFrom('entries').select('id').where('githubId', '=', `closed:${issue.id}`).execute()).toHaveLength(1);

    await syncProject(deps(fakeWork([closed], [pr])), project);
    await syncProject(deps(fakeWork([closed], [pr])), project);

    expect(await testDb().selectFrom('entries').select('id').where('githubId', '=', `closed:${issue.id}`).execute()).toHaveLength(0);
    const row = await issueRow(issue.id);
    const prRow = await testDb().selectFrom('pullRequests').select('id').where('projectId', '=', project.id).where('number', '=', pr.number).executeTakeFirstOrThrow();
    expect(row).toMatchObject({ status: 'resolved', resolvedByPrId: prRow.id });
    const fixing = await testDb().selectFrom('entryIssues').select('entryId').where('issueId', '=', row?.id ?? '').where('resolves', '=', true).execute();
    expect(fixing).toHaveLength(1);
  });

  it('BR-55 repair: an issue closed twice loses its "Closed on GitHub" entry; a dry run changes nothing', async () => {
    const project = await linkedProject();
    const issue = anIssueOnGithub();
    const alone = anIssueOnGithub();
    const pr = aMergedPr({ body: `Closes #${String(issue.number)}` });
    await syncProject(deps(fakeWork([issue, alone], [pr])), project);
    await syncProject(deps(fakeWork([{ ...alone, open: false, closedAt: '2026-12-22T15:00:00Z' }], [pr])), project);
    // How the old sync left it: a "Closed on GitHub" entry as well as the pull request's.
    const row = await issueRow(issue.id);
    const [entry] = await testDb().insertInto('entries').values({ projectId: project.id, workDate: '2026-12-22', description: `Closed on GitHub: ${issue.title}`, githubId: `closed:${issue.id}` }).returning('id').execute();
    await testDb().insertInto('entryIssues').values({ projectId: project.id, entryId: entry?.id ?? '', issueId: row?.id ?? '', resolves: true }).execute();
    const closedEntries = async () => await testDb().selectFrom('entries').select('githubId').where('projectId', '=', project.id).where('githubId', 'like', 'closed:%').orderBy('githubId').execute();
    expect(await closedEntries()).toHaveLength(2);

    const dry = await removeClosedEntriesFixedByPullRequests(testDb(), project.id, { dryRun: true });
    expect(dry.map((found) => found.entryId)).toEqual([entry?.id]);
    expect(await closedEntries()).toHaveLength(2);

    await removeClosedEntriesFixedByPullRequests(testDb(), project.id, { dryRun: false });
    expect(await closedEntries()).toEqual([{ githubId: `closed:${alone.id}` }]);
    expect(await issueRow(issue.id)).toMatchObject({ status: 'resolved' });
  });

  it('BR-53: a later sync follows GitHub: new dates move the plan item, a reopened issue reopens; nothing is copied twice', async () => {
    const project = await linkedProject();
    const issue = anIssueOnGithub();
    await syncProject(deps(fakeWork([issue])), project);

    const moved = { ...issue, fields: { ...issue.fields, status: 'Blocked', week: isoDate('2026-12-28') } };
    const result = await syncProject(deps(fakeWork([moved])), project);

    expect(result.ok && result.value.counts).toMatchObject({ issuesAdded: 0, planItemsAdded: 0, planItemsMoved: 1 });
    const item = await testDb()
      .selectFrom('planItems')
      .select(['dueDate', 'status'])
      .where('githubId', '=', issue.id)
      .executeTakeFirstOrThrow();
    expect(item).toEqual({ dueDate: '2027-01-01', status: 'blocked' });
    expect(await issueRow(issue.id)).toMatchObject({ status: 'in_progress', deadline: '2027-01-01' });
  });

  it('BR-56: a dry run counts and writes nothing; a GitHub failure is recorded', async () => {
    const project = await linkedProject();
    const dry = await syncProject(deps(fakeWork([anIssueOnGithub()])), project, { dryRun: true });
    expect(dry.ok && dry.value.counts.issuesAdded).toBe(1);
    expect(await testDb().selectFrom('issues').select('id').where('projectId', '=', project.id).execute()).toEqual([]);
    expect((await getGithubSettings(testDb(), project.id))?.lastRun).toBeNull();

    const failing: WorkClient = { ...fakeWork([]), fetchProject: () => Promise.resolve(err('unauthorized')) };
    const failed = await syncProject(deps(failing), project);
    expect(failed.ok).toBe(false);
    expect((await getGithubSettings(testDb(), project.id))?.lastRun).toMatchObject({ outcome: 'failed' });
  });

  it('BR-53: rows copied from GitHub cannot be changed here, and a quick log cannot close them', async () => {
    const project = await linkedProject();
    const github = anIssueOnGithub();
    await syncProject(deps(fakeWork([github])), project);
    const issue = await issueRow(github.id);
    const item = await testDb().selectFrom('planItems').select('id').where('githubId', '=', github.id).executeTakeFirstOrThrow();
    const ali = await testDb().selectFrom('people').select('id').where('githubLogin', '=', 'ali-dev').executeTakeFirstOrThrow();
    const refused = { ok: false, error: { code: 'conflict', message: fromGithubMessage } };

    expect(await updateIssue(testDb(), project.id, issue?.id ?? '', { title: 'x' })).toEqual(refused);
    expect(await setIssueStatus(testDb(), project.id, issue?.id ?? '', { status: 'open' })).toEqual(refused);
    expect(await deleteIssue(testDb(), project.id, issue?.id ?? '')).toEqual(refused);
    expect(await setPlanItemStatus(testDb(), project.id, item.id, { status: 'blocked' })).toEqual(refused);
    const closing = await createEntry(prDeps(testDb()), project.id, {
      workDate: '2026-12-22', description: 'Deployed', personIds: [ali.id], issueIds: [issue?.id ?? ''], [`issue.${issue?.id ?? ''}.resolves`]: 'on',
    });
    expect(closing.ok).toBe(false);

    const pr = aMergedPr({ body: `Fixes #${String(github.number)}` });
    await syncProject(deps(fakeWork([github], [pr])), project);
    const entry = await testDb().selectFrom('entries').select('id').where('githubId', '=', pr.id).executeTakeFirstOrThrow();
    expect(await deleteEntry(testDb(), project.id, entry.id)).toEqual(refused);
  });

  it('BR-51: links a project to a GitHub Project of an allowed organisation, or unlinks it', async () => {
    const project = await aProject(testDb());
    const allowed = ['acme'];

    expect(await linkGithubProject(testDb(), allowed, project.id, { githubOwner: 'other', githubProjectNumber: '3', githubSince: '2026-12-18' }))
      .toMatchObject({ ok: false, error: { code: 'invalid', fieldErrors: { githubOwner: expect.any(String) as string } } });
    expect(await linkGithubProject(testDb(), allowed, project.id, { githubOwner: 'acme', githubProjectNumber: '3', githubSince: '2026-12-18' }))
      .toEqual({ ok: true, value: { id: project.id } });
    expect(await getGithubSettings(testDb(), project.id)).toMatchObject({ owner: 'acme', projectNumber: 3, since: '2026-12-18' });
    expect(await linkGithubProject(testDb(), allowed, project.id, { githubOwner: '', githubProjectNumber: '', githubSince: '' }))
      .toEqual({ ok: true, value: { id: project.id } });
    expect(await getGithubSettings(testDb(), project.id)).toMatchObject({ owner: null, projectNumber: null, since: null });
  });
  it('BR-57: a project that stops following GitHub can drop its copies, so another project can copy the same work', async () => {
    const first = await linkedProject();
    const issue = anIssueOnGithub();
    const pr = aMergedPr({ body: `Fixes #${String(issue.number)}` });
    const work = fakeWork([issue], [pr]);
    await syncProject(deps(work), first);

    expect(await removeGithubCopies(testDb(), first.id)).toMatchObject({ ok: false, error: { code: 'conflict' } });
    await linkGithubProject(testDb(), ['acme'], first.id, { githubOwner: '', githubProjectNumber: '', githubSince: '' });
    expect(await removeGithubCopies(testDb(), first.id)).toEqual({ ok: true, value: { entries: 1, planItems: 1, plans: 1, issues: 1, pullRequests: 1 } });

    const second = await aProject(testDb(), { githubOwner: 'acme', githubProjectNumber: 3, githubSince: since });
    await syncProject(deps(work), { id: second.id, name: second.name, githubOwner: 'acme', githubProjectNumber: 3, githubSince: since });
    expect(await issueRow(issue.id)).toMatchObject({ projectId: second.id, status: 'resolved' });

    const handWritten = await aProject(testDb());
    await anIssue(testDb(), handWritten.id);
    expect(await removeGithubCopies(testDb(), handWritten.id)).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });
  it('BR-58: a copied issue keeps its GitHub issue type, and a pull request naming no issue takes its title\'s kind', async () => {
    const project = await linkedProject();
    const bug = anIssueOnGithub({ type: 'Bug' });
    const odd = anIssueOnGithub({ type: 'Epic' });
    const feature = aMergedPr({ title: 'feat(admin): add the app switch' });
    const chore = aMergedPr({ title: 'chore: bump the runner' });

    await syncProject(deps(fakeWork([bug, odd], [feature, chore])), project);

    expect(await issueRow(bug.id)).toMatchObject({ kind: 'bug' });
    expect(await issueRow(odd.id)).toMatchObject({ kind: null });

    await testDb().updateTable('entries').set({ kind: null }).where('githubId', '=', chore.id).execute();
    await syncProject(deps(fakeWork([bug, odd], [feature, chore])), project);
    const kinds = await testDb().selectFrom('entries').select(['githubId', 'kind']).where('githubId', 'in', [feature.id, chore.id]).orderBy('githubId').execute();
    expect(kinds).toEqual([{ githubId: feature.id, kind: 'feature' }, { githubId: chore.id, kind: 'task' }].sort((a, b) => a.githubId.localeCompare(b.githubId)));
  });

  it('BR-60: a pull request without Issue/Cause/Fix lines gets its changes list as notes, and older copies are filled in once', async () => {
    const project = await linkedProject();
    const issue = anIssueOnGithub();
    const fixing = aMergedPr({ title: 'fix: support chat', body: `Closes #${String(issue.number)}\n\n## What changes\n- **Safe resend.** Same id.\n- **Older messages.** Paging.` });
    const own = aMergedPr({ title: 'feat: wallet', body: 'Adds a wallet screen.\n\n- **Balance** on top\n- **History** below' });

    await syncProject(deps(fakeWork([issue], [fixing, own])), project);

    const entryOf = async (githubId: string) =>
      await testDb().selectFrom('entries').select(['id', 'description']).where('githubId', '=', githubId).executeTakeFirstOrThrow();
    const linkOf = async (entryId: string) =>
      await testDb().selectFrom('entryIssues').select(['summary', 'cause', 'fix']).where('entryId', '=', entryId).executeTakeFirstOrThrow();
    const fixingEntry = await entryOf(fixing.id);
    expect(await linkOf(fixingEntry.id)).toEqual({ summary: '', cause: '', fix: 'Safe resend; Older messages' });
    expect((await entryOf(own.id)).description).toBe('feat: wallet\nIssue: Adds a wallet screen.\nFix: Balance; History');

    // Entries copied before BR-60 have bare titles and empty links: the next run fills them, once.
    await testDb().updateTable('entryIssues').set({ fix: '' }).where('entryId', '=', fixingEntry.id).execute();
    await testDb().updateTable('entries').set({ description: 'feat: wallet' }).where('githubId', '=', own.id).execute();
    const second = await syncProject(deps(fakeWork([issue], [fixing, own])), project);
    expect(second.ok && second.value.counts.notesAdded).toBe(2);
    expect((await linkOf(fixingEntry.id)).fix).toBe('Safe resend; Older messages');
    expect((await entryOf(own.id)).description).toBe('feat: wallet\nIssue: Adds a wallet screen.\nFix: Balance; History');
    const third = await syncProject(deps(fakeWork([issue], [fixing, own])), project);
    expect(third.ok && third.value.counts.notesAdded).toBe(0);
  });

  it('BR-60: a pull request that fixes several issues keeps its notes once, on the entry, and later runs leave its links empty', async () => {
    const project = await linkedProject();
    const first = anIssueOnGithub();
    const second = anIssueOnGithub();
    const pr = aMergedPr({
      title: 'feat: app review changes',
      body: `Closes #${String(first.number)}, closes #${String(second.number)}\n\n**Issue:** review asked for changes\n**Cause:** screens differ\n**Fix:** applied them`,
    });

    await syncProject(deps(fakeWork([first, second], [pr])), project);
    await syncProject(deps(fakeWork([first, second], [pr])), project);

    const entry = await testDb().selectFrom('entries').select(['id', 'description']).where('githubId', '=', pr.id).executeTakeFirstOrThrow();
    expect(entry.description).toBe('feat: app review changes\nIssue: review asked for changes\nCause: screens differ\nFix: applied them');
    const links = await testDb().selectFrom('entryIssues').select(['summary', 'cause', 'fix', 'resolves']).where('entryId', '=', entry.id).execute();
    expect(links).toEqual([
      { summary: '', cause: '', fix: '', resolves: true },
      { summary: '', cause: '', fix: '', resolves: true },
    ]);
  });

  it('BR-60 repair: notes repeated on every issue link of an older copy move once into its text; a dry run and edited notes change nothing', async () => {
    const project = await linkedProject();
    const issues = [anIssueOnGithub(), anIssueOnGithub(), anIssueOnGithub()];
    const repeated = aMergedPr({ title: 'feat: many', body: `Closes #${String(issues[0]?.number)}, closes #${String(issues[1]?.number)}` });
    const edited = aMergedPr({ title: 'fix: two', body: `Closes #${String(issues[1]?.number)}, closes #${String(issues[2]?.number)}` });
    await syncProject(deps(fakeWork(issues, [repeated, edited])), project);
    const entryId = async (githubId: string) => (await testDb().selectFrom('entries').select('id').where('githubId', '=', githubId).executeTakeFirstOrThrow()).id;
    const repeatedId = await entryId(repeated.id);
    const editedId = await entryId(edited.id);
    // How copies were written before: the same notes on every link, the text a bare title.
    await testDb().updateTable('entries').set({ description: 'feat: many' }).where('id', '=', repeatedId).execute();
    await testDb().updateTable('entryIssues').set({ summary: 'asked', cause: 'differs', fix: 'done' }).where('entryId', 'in', [repeatedId, editedId]).execute();
    const [editedLink] = await testDb().selectFrom('entryIssues').select('issueId').where('entryId', '=', editedId).execute();
    await testDb().updateTable('entryIssues').set({ fix: 'done by hand' }).where('entryId', '=', editedId).where('issueId', '=', editedLink?.issueId ?? '').execute();
    const snapshot = async () => await testDb().selectFrom('entryIssues').select(['entryId', 'issueId', 'summary', 'cause', 'fix']).where('entryId', 'in', [repeatedId, editedId]).orderBy('entryId').orderBy('issueId').execute();
    const before = await snapshot();

    const dry = await repairRepeatedPullRequestNotes(testDb(), project.id, { dryRun: true });
    expect(dry.map(({ entryId: id, issues: n, skipped }) => ({ id, n, skipped })).sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [{ id: repeatedId, n: 2, skipped: null }, { id: editedId, n: 2, skipped: 'notes differ' }].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(await snapshot()).toEqual(before);

    await repairRepeatedPullRequestNotes(testDb(), project.id, { dryRun: false });
    const text = await testDb().selectFrom('entries').select('description').where('id', '=', repeatedId).executeTakeFirstOrThrow();
    expect(text.description).toBe('feat: many\nIssue: asked\nCause: differs\nFix: done');
    const after = await snapshot();
    expect(after.filter((link) => link.entryId === repeatedId).every((link) => link.summary === '' && link.cause === '' && link.fix === '')).toBe(true);
    expect(after.filter((link) => link.entryId === editedId)).toEqual(before.filter((link) => link.entryId === editedId));
    expect(await repairRepeatedPullRequestNotes(testDb(), project.id, { dryRun: true })).toHaveLength(1);

    // A sync that already wrote the same notes into the text: only the links are cleared.
    await testDb().updateTable('entryIssues').set({ summary: 'asked', cause: 'differs', fix: 'done' }).where('entryId', '=', repeatedId).execute();
    const again = await repairRepeatedPullRequestNotes(testDb(), project.id, { dryRun: false });
    expect(again.find((row) => row.entryId === repeatedId)?.skipped).toBeNull();
    expect((await testDb().selectFrom('entries').select('description').where('id', '=', repeatedId).executeTakeFirstOrThrow()).description).toBe('feat: many\nIssue: asked\nCause: differs\nFix: done');
    expect((await snapshot()).filter((link) => link.entryId === repeatedId).every((link) => link.summary === '' && link.cause === '' && link.fix === '')).toBe(true);
  });

  it('BR-59: a published release is copied once, with the pull requests its notes list, and cannot be changed here', async () => {
    const project = await linkedProject();
    const listed = aMergedPr({ number: 401, title: 'feat: wallet quotes' });
    const other = aMergedPr({ number: 402, title: 'fix: chat' });
    const release: GitHubRelease = {
      id: 'RE_1', owner: 'acme', repo: 'app', tagName: 'v1.1.0', publishedAt: '2026-12-22T19:30:00Z', url: 'https://github.com/acme/app/releases/tag/v1.1.0',
      notes: '### Features\n\n* wallet quotes ([#401](https://github.com/acme/app/issues/401)) ([abc1234](https://github.com/acme/app/commit/abc1234))\n',
    };
    const old: GitHubRelease = { ...release, id: 'RE_0', tagName: 'v1.0.0', publishedAt: '2026-12-01T10:00:00Z' };

    await syncProject(deps(fakeWork([], [listed, other], [release, old])), project);
    await syncProject(deps(fakeWork([], [listed, other], [release, old])), project);

    const rows = await testDb().selectFrom('releases').selectAll().where('projectId', '=', project.id).execute();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ version: 'app v1.1.0', status: 'released', releasedOn: '2026-12-22', githubId: 'RE_1', repository: 'acme/app' });
    const linked = await testDb()
      .selectFrom('releasePullRequests as rp')
      .innerJoin('pullRequests as pr', 'pr.id', 'rp.pullRequestId')
      .select('pr.number')
      .where('rp.releaseId', '=', rows[0]?.id ?? '')
      .execute();
    expect(linked).toEqual([{ number: 401 }]);
    const id = rows[0]?.id ?? '';
    expect(await updateRelease(testDb(), project.id, id, { version: 'x', status: 'planned' })).toMatchObject({ ok: false, error: { code: 'conflict', message: fromGithubMessage } });
    expect(await deleteRelease(testDb(), project.id, id)).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });

  it('BR-61: rows under a renamed repository take its new name, so its issues and pull requests still match', async () => {
    const project = await linkedProject();
    const issue = anIssueOnGithub({ number: 7, url: 'https://github.com/acme/app/issues/7' });
    const handWritten = await anIssue(testDb(), project.id, { externalUrl: 'https://github.com/Acme/old-app/issues/7' });
    await aPullRequest(testDb(), project.id, { repo: 'old-app', number: 50 });
    const twinOld = await aPullRequest(testDb(), project.id, { repo: 'old-app', number: 51 });
    const twinNew = await aPullRequest(testDb(), project.id, { repo: 'app', number: 51 });
    const oneLink = await anEntry(testDb(), project.id, { pullRequestId: twinOld.id });
    const bothLinks = await anEntry(testDb(), project.id, { pullRequestIds: [twinOld.id, twinNew.id] });
    await aRelease(testDb(), project.id, { githubId: 'RE_OLD', repository: 'acme/old-app' });
    const fixing = aMergedPr({ body: 'Fixes acme/old-app#7' });
    const renamed = { 'acme/old-app': { owner: 'acme', repo: 'app' } };

    const first = await syncProject(deps(fakeWork([issue], [fixing], [], renamed)), project);

    expect(first.ok && first.value.counts.repositoriesRenamed).toBe(1);
    expect(await testDb().selectFrom('issues').select(['githubId', 'externalUrl', 'status']).where('id', '=', handWritten.id).executeTakeFirst())
      .toEqual({ githubId: issue.id, externalUrl: 'https://github.com/acme/app/issues/7', status: 'resolved' });
    const rows = await testDb().selectFrom('pullRequests').select(['id', 'repo', 'number']).where('projectId', '=', project.id).orderBy('number').execute();
    const renamedRows = rows.filter((row) => row.number === 50 || row.number === 51);
    expect(renamedRows.map((row) => [row.repo, row.number])).toEqual([['app', 50], ['app', 51]]);
    expect(renamedRows[1]?.id).toBe(twinNew.id);
    const links = await testDb().selectFrom('entryPullRequests').select(['entryId', 'pullRequestId']).where('entryId', 'in', [oneLink.id, bothLinks.id]).execute();
    expect(links).toHaveLength(2);
    expect(links.every((link) => link.pullRequestId === twinNew.id)).toBe(true);
    expect(await testDb().selectFrom('releases').select('repository').where('projectId', '=', project.id).execute()).toEqual([{ repository: 'acme/app' }]);

    const lookups: string[] = [];
    const second = await syncProject(deps(fakeWork([issue], [], [], renamed, lookups)), project);
    expect(second.ok && second.value.counts.repositoriesRenamed).toBe(0);
    expect(lookups).toEqual([]);
  });
});
