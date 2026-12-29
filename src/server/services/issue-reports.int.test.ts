import { describe, expect, it, vi } from 'vitest';
import { err, ok } from '#src/lib/result.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import type { ItemFieldValue, WorkClient } from '#src/server/github/work.ts';
import { insertMember } from '#src/server/repositories/members.ts';
import { aPerson, aProject } from '#tests/fixtures/builders.ts';
import { testDb } from '#tests/setup/test-db.ts';
import { getReportForm, mediaDownloadUrl, prepareUpload, reportIssue, type IssueReportDeps } from './issue-reports.ts';

const r2 = { accountId: 'a'.repeat(32), accessKeyId: 'key', secretAccessKey: 'secret', bucket: 'worklog-media' };
const owner = 42;
const ids = ['11111111-2222-4333-8444-555555555555', '66666666-7777-4888-8999-000000000000', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'];

type Overrides = {
  readonly stored?: Readonly<Record<string, { size: number; type: string }>>;
  readonly addFails?: boolean;
  readonly createFails?: boolean;
  /** Logins GitHub drops (no access to the repository). */
  readonly dropped?: readonly string[];
  /** GitHub drops the issue type (no push access). */
  readonly dropType?: boolean;
  /** Project fields GitHub does not have. */
  readonly missingFields?: readonly string[];
};

function fakes(overrides: Overrides = {}) {
  const created: { repo: string; title: string; body: string; assignees?: readonly string[]; type?: string }[] = [];
  const added: { org: string; number: number; issueId: number }[] = [];
  const fieldsSet: { item: string; values: readonly ItemFieldValue[] }[] = [];
  const comments: { issue: string; body: string }[] = [];
  const github: GitHubClient = {
    fetchPullRequest: () => Promise.resolve(err('not_found_or_no_access')),
    fetchUser: () => Promise.resolve(err('not_found_or_no_access')),
    listOrgMembers: () => Promise.resolve(ok([])),
    addAssignees: () => Promise.resolve(ok([])),
    createIssue: (repository, issue) => {
      created.push({ repo: `${repository.owner}/${repository.repo}`, ...issue });
      const assignees = (issue.assignees ?? []).filter((login) => !(overrides.dropped ?? []).includes(login));
      return Promise.resolve(overrides.createFails === true ? err('forbidden') : ok({ id: 9000 + created.length, number: 12, url: `https://github.com/${repository.owner}/${repository.repo}/issues/12`, assignees, type: overrides.dropType === true ? null : (issue.type ?? null) }));
    },
    addIssueToProject: (org, number, issueId) => {
      added.push({ org, number, issueId });
      return Promise.resolve(overrides.addFails === true ? err('forbidden') : ok('PVTI_item'));
    },
    addComment: (repository, number, body) => {
      comments.push({ issue: `${repository.owner}/${repository.repo}#${String(number)}`, body });
      return Promise.resolve(ok(null));
    },
    setIssueType: () => Promise.resolve(err('forbidden')),
  };
  const work: WorkClient = {
    fetchProject: () => Promise.resolve(err('not_found_or_no_access')),
    fetchMergedPullRequests: () => Promise.resolve(ok([])),
    fetchReleases: () => Promise.resolve(ok([])),
    fetchRepository: () => Promise.resolve(ok(null)),
    fetchProjectRepositories: () => Promise.resolve(ok([{ owner: 'acme', repo: 'app' }, { owner: 'acme', repo: 'api' }])),
    findProjectItem: () => Promise.resolve(ok(null)),
    setItemFields: (_owner, _number, item, values) => {
      fieldsSet.push({ item, values });
      return Promise.resolve(ok(values.map((value) => value.field).filter((field) => !(overrides.missingFields ?? []).includes(field))));
    },
    fetchIssue: () => Promise.resolve(ok(null)),
    transferIssue: () => Promise.resolve(err('forbidden')),
  };
  const stored = overrides.stored ?? {};
  const fetchImpl = vi.fn((input: string | URL | Request) => {
    const key = decodeURIComponent(new URL(input instanceof Request ? input.url : input.toString()).pathname.replace('/worklog-media/', ''));
    const object = stored[key];
    return Promise.resolve(object === undefined ? new Response(null, { status: 404 }) : new Response(null, { status: 200, headers: { 'content-length': String(object.size), 'content-type': object.type } }));
  });
  let next = 0;
  const deps: IssueReportDeps = {
    db: testDb(), github, work, r2, appUrl: 'https://worklog.example.com', ownerUserId: owner, ownerName: 'Kasim',
    fetch: fetchImpl, now: () => new Date('2026-12-28T10:00:00Z'), newId: () => ids[next++ % ids.length] ?? '',
  };
  return { deps, created, added, fieldsSet, comments };
}

const linked = async () => (await aProject(testDb(), { githubOwner: 'acme', githubProjectNumber: 2, githubSince: '2026-12-18' })).id;
const imageKey = `reports/2026-12/${ids[0] ?? ''}.png`;
const videoKey = `reports/2026-12/${ids[1] ?? ''}.mp4`;
const secondImageKey = `reports/2026-12/${ids[2] ?? ''}.webp`;

describe('reporting an issue', () => {
  it('BR-63: offers the GitHub Project’s repositories, and explains when it cannot', async () => {
    const { deps } = fakes();
    const projectId = await linked();
    const unlinked = (await aProject(testDb())).id;

    await aPerson(testDb(), { name: 'Sam', githubLogin: 'sam-dev' });
    await aPerson(testDb(), { name: 'No login' });

    expect(await getReportForm(deps, projectId)).toEqual({ available: true, repositories: ['acme/api', 'acme/app'], assignees: [{ login: 'sam-dev', name: 'Sam' }] });
    expect(await getReportForm(deps, unlinked)).toMatchObject({ available: false });
    expect(await getReportForm({ ...deps, r2: null }, projectId)).toMatchObject({ available: false });
  });

  it('BR-63: gives a signed upload URL only for an allowed file', () => {
    const { deps } = fakes();

    const prepared = prepareUpload(deps, { kind: 'image', contentType: 'image/png', size: 5000 });
    expect(prepared.ok && prepared.value.key).toBe(imageKey);
    expect(prepared.ok && prepared.value.viewUrl).toBe(`https://worklog.example.com/media/${imageKey}`);
    expect(prepared.ok && new URL(prepared.value.uploadUrl).searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(prepareUpload(deps, { kind: 'video', contentType: 'video/mp4', size: 200 * 1024 * 1024 })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { video: 'The video is larger than 100 MB.' } },
    });
  });

  it('BR-63: opens the issue with links to its files (not again for images the description links), puts it on the GitHub Project and keeps the report', async () => {
    const { deps, created, added } = fakes({
      stored: {
        [imageKey]: { size: 5000, type: 'image/png' },
        [videoKey]: { size: 9_000_000, type: 'video/mp4' },
        [secondImageKey]: { size: 7000, type: 'image/webp' },
      },
    });
    const projectId = await linked();
    await insertMember(testDb(), { githubUserId: 77, githubLogin: 'sam-dev' });
    await aPerson(testDb(), { name: 'Sam', githubLogin: 'Sam-Dev' });
    const description = `Tap save twice: [Image: a.png](https://worklog.example.com/media/${imageKey})`;

    const result = await reportIssue(deps, projectId, '77', { repository: 'acme/app', title: ' Save fails ', description, imageKeys: [imageKey, secondImageKey], videoKeys: [videoKey] });

    expect(result).toEqual({ ok: true, value: { url: 'https://github.com/acme/app/issues/12', onProject: true, assigned: null, dated: null, prioritised: null, typed: null, parts: [] } });
    expect(created).toEqual([{
      repo: 'acme/app',
      title: 'Save fails',
      body: `${description}\n\n**Image:** https://worklog.example.com/media/${secondImageKey}\n\n**Video:** https://worklog.example.com/media/${videoKey}\n\n_Reported by Sam via Worklog. Files open for signed-in Worklog users._`,
    }]);
    expect(added).toEqual([{ org: 'acme', number: 2, issueId: 9001 }]);
    // The first image and video stay in the old columns too, for an older build.
    expect(await testDb().selectFrom('issueReports').select(['repository', 'githubIssueUrl', 'imageKey', 'videoKey', 'reportedBy']).execute()).toEqual([
      { repository: 'acme/app', githubIssueUrl: 'https://github.com/acme/app/issues/12', imageKey, videoKey, reportedBy: '77' },
    ]);
    expect(await testDb().selectFrom('issueReportMedia').select(['key', 'kind', 'position']).orderBy('kind').orderBy('position').execute()).toEqual([
      { key: imageKey, kind: 'image', position: 0 },
      { key: secondImageKey, kind: 'image', position: 1 },
      { key: videoKey, kind: 'video', position: 0 },
    ]);
    expect(await mediaDownloadUrl(deps, imageKey)).toContain('X-Amz-Signature=');
    expect(await mediaDownloadUrl(deps, secondImageKey)).toContain('X-Amz-Signature=');
    expect(await mediaDownloadUrl(deps, `reports/2026-12/${'0'.repeat(8)}-0000-4000-8000-${'0'.repeat(12)}.png`)).toBeNull();
  });

  it('BR-63: a file already in a report cannot be attached again, and a report an older build wrote still serves its files', async () => {
    const { deps } = fakes({ stored: { [imageKey]: { size: 5000, type: 'image/png' } } });
    const projectId = await linked();
    await reportIssue(deps, projectId, String(owner), { repository: 'acme/app', title: 'x', imageKeys: [imageKey] });

    expect(await reportIssue(deps, projectId, String(owner), { repository: 'acme/app', title: 'y', imageKeys: [imageKey] })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { image: 'Attach the image again.' } },
    });

    await testDb().insertInto('issueReports').values({ projectId, repository: 'acme/app', title: 'old', githubIssueUrl: 'https://github.com/acme/app/issues/1', videoKey, reportedBy: '42' }).execute();
    expect(await mediaDownloadUrl(deps, videoKey)).toContain('X-Amz-Signature=');
  });

  it('BR-63: the owner is named by REPORT_AUTHOR_NAME, and a report needs no files', async () => {
    const { deps, created } = fakes();
    const projectId = await linked();

    await reportIssue(deps, projectId, String(owner), { repository: 'ACME/API', title: 'Typo' });

    expect(created).toEqual([{ repo: 'acme/api', title: 'Typo', body: '_Reported by Kasim via Worklog. Files open for signed-in Worklog users._' }]);
  });

  it('BR-63: the owner assigns the issue and sets its Target date and Priority, so the sync can copy it', async () => {
    const { deps, created, fieldsSet } = fakes();
    const projectId = await linked();
    await aPerson(testDb(), { name: 'Sam', githubLogin: 'sam-dev' });

    const result = await reportIssue(deps, projectId, String(owner), { repository: 'acme/app', title: 'x', assignee: 'Sam-Dev', targetDate: '2026-12-31', priority: 'urgent' });

    expect(result).toMatchObject({ ok: true, value: { assigned: true, dated: true, prioritised: true } });
    expect(created[0]?.assignees).toEqual(['sam-dev']);
    expect(fieldsSet).toEqual([{ item: 'PVTI_item', values: [{ field: 'Target date', date: '2026-12-31' }, { field: 'Priority', option: 'urgent' }] }]);
  });

  it('BR-63: only the owner assigns, dates or prioritises; a member’s report waits for that', async () => {
    const { deps, created } = fakes();
    const projectId = await linked();
    await insertMember(testDb(), { githubUserId: 77, githubLogin: 'sam-dev' });
    await aPerson(testDb(), { name: 'Sam', githubLogin: 'sam-dev' });

    expect(await reportIssue(deps, projectId, '77', { repository: 'acme/app', title: 'x', assignee: 'sam-dev', targetDate: '2026-12-31', priority: 'high' })).toEqual({
      ok: false,
      error: { code: 'invalid', fieldErrors: { assignee: 'Only the owner sets this.', targetDate: 'Only the owner sets this.', priority: 'Only the owner sets this.' } },
    });
    expect(created).toEqual([]);
    expect(await reportIssue(deps, projectId, '77', { repository: 'acme/app', title: 'x' })).toMatchObject({
      ok: true, value: { assigned: null, dated: null, prioritised: null },
    });
  });

  it('BR-64: opens a linked part in each other repository ticked, with its own assignee, and notes them on the first', async () => {
    const { deps, created, fieldsSet, comments } = fakes();
    const projectId = await linked();
    await aPerson(testDb(), { name: 'Sam', githubLogin: 'sam-dev' });
    await aPerson(testDb(), { name: 'Joy', githubLogin: 'joy-api' });

    const result = await reportIssue(deps, projectId, String(owner), {
      repository: 'acme/app', title: 'Book a broker', description: 'Both sides.', kind: 'feature', assignee: 'sam-dev', targetDate: '2026-12-31',
      alsoIn: ['acme/api', 'acme/app', 'acme/api'], 'alsoAssignee:acme/api': 'joy-api',
    });

    expect(result).toMatchObject({
      ok: true,
      value: { url: 'https://github.com/acme/app/issues/12', parts: [{ repository: 'acme/api', url: 'https://github.com/acme/api/issues/12', assigned: true, onProject: true }] },
    });
    expect(created.map((issue) => [issue.repo, issue.assignees, issue.type])).toEqual([['acme/app', ['sam-dev'], 'Feature'], ['acme/api', ['joy-api'], 'Feature']]);
    expect(created[1]?.body).toMatch(/_Part of the same work as https:\/\/github\.com\/acme\/app\/issues\/12\._$/);
    expect(fieldsSet).toHaveLength(2);
    expect(comments).toEqual([{ issue: 'acme/app#12', body: 'Also opened in: https://github.com/acme/api/issues/12' }]);
  });

  it('BR-64: a member may tick other repositories but not assign them; unknown repositories are refused', async () => {
    const { deps, created } = fakes();
    const projectId = await linked();
    await insertMember(testDb(), { githubUserId: 77, githubLogin: 'sam-dev' });
    await aPerson(testDb(), { name: 'Sam', githubLogin: 'sam-dev' });

    expect(await reportIssue(deps, projectId, '77', { repository: 'acme/app', title: 'x', alsoIn: ['acme/api'], 'alsoAssignee:acme/api': 'sam-dev' })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { alsoIn: 'Only the owner assigns the other parts.' } },
    });
    expect(await reportIssue(deps, projectId, '77', { repository: 'acme/app', title: 'x', alsoIn: ['acme/other'] })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { alsoIn: 'Choose the project’s repositories.' } },
    });
    expect(created).toEqual([]);
    expect(await reportIssue(deps, projectId, '77', { repository: 'acme/app', title: 'x', alsoIn: ['acme/api'] })).toMatchObject({
      ok: true, value: { parts: [{ repository: 'acme/api', assigned: null }] },
    });
  });

  it('BR-63, BR-58: anyone can set the issue type, and is told when GitHub dropped it', async () => {
    const projectId = await linked();
    await insertMember(testDb(), { githubUserId: 77, githubLogin: 'sam-dev' });
    const { deps, created } = fakes();

    expect(await reportIssue(deps, projectId, '77', { repository: 'acme/app', title: 'x', kind: 'bug' })).toMatchObject({ ok: true, value: { typed: true } });
    expect(created[0]?.type).toBe('Bug');

    const dropped = fakes({ dropType: true });
    expect(await reportIssue(dropped.deps, projectId, '77', { repository: 'acme/app', title: 'x', kind: 'task' })).toMatchObject({ ok: true, value: { typed: false } });
  });

  it('BR-63: says when GitHub dropped the assignee or the project lacks a field', async () => {
    const { deps } = fakes({ dropped: ['sam-dev'], missingFields: ['Target date', 'Priority'] });
    const projectId = await linked();
    await aPerson(testDb(), { name: 'Sam', githubLogin: 'sam-dev' });

    expect(
      await reportIssue(deps, projectId, String(owner), { repository: 'acme/app', title: 'x', assignee: 'sam-dev', targetDate: '2026-12-31', priority: 'low' }),
    ).toMatchObject({ ok: true, value: { assigned: false, dated: false, prioritised: false } });
  });

  it('BR-63: no field is set when the issue could not join the GitHub Project', async () => {
    const { deps, fieldsSet } = fakes({ addFails: true });

    expect(await reportIssue(deps, await linked(), String(owner), { repository: 'acme/app', title: 'x', targetDate: '2026-12-31' })).toMatchObject({
      ok: true, value: { onProject: false, dated: false },
    });
    expect(fieldsSet).toEqual([]);
  });

  it.each([
    ['an assignee who is not a person with a GitHub login', { repository: 'acme/app', title: 'x', assignee: 'stranger' }, { assignee: 'Choose someone from the list.' }],
    ['a Target date that is not a date', { repository: 'acme/app', title: 'x', targetDate: '2026-02-30' }, { targetDate: 'Enter a date.' }],
    ['a priority not on the list', { repository: 'acme/app', title: 'x', priority: 'asap' }, { priority: 'Choose a priority from the list.' }],
    ['a type not on the list', { repository: 'acme/app', title: 'x', kind: 'epic' }, { kind: 'Choose a type from the list.' }],
    ['a repository not on the GitHub Project', { repository: 'acme/other', title: 'x' }, { repository: 'Choose one of the project’s repositories.' }],
    ['a file that never arrived', { repository: 'acme/app', title: 'x', imageKeys: [imageKey] }, { image: 'The image did not finish uploading. Attach it again.' }],
    ['a key the server did not give', { repository: 'acme/app', title: 'x', imageKeys: ['other/thing.png'] }, { image: 'Attach the image again.' }],
    ['an image sent under the video', { repository: 'acme/app', title: 'x', videoKeys: [imageKey] }, { video: 'Attach the video again.' }],
    ['more than 3 videos', { repository: 'acme/app', title: 'x', videoKeys: ['a', 'b', 'c', 'd'] }, { video: 'Attach at most 3 videos.' }],
  ])('BR-63: refuses %s and opens nothing', async (_label, input, fieldErrors) => {
    const { deps, created } = fakes();
    const projectId = await linked();

    expect(await reportIssue(deps, projectId, String(owner), input)).toEqual({ ok: false, error: { code: 'invalid', fieldErrors } });
    expect(created).toEqual([]);
  });

  it('BR-63: refuses the same image attached twice', async () => {
    const { deps, created } = fakes({ stored: { [imageKey]: { size: 5000, type: 'image/png' } } });

    expect(await reportIssue(deps, await linked(), String(owner), { repository: 'acme/app', title: 'x', imageKeys: [imageKey, imageKey] })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { image: 'Each image is attached once.' } },
    });
    expect(created).toEqual([]);
  });

  it('BR-63: refuses an upload larger than allowed, checked on the stored object', async () => {
    const { deps, created } = fakes({ stored: { [imageKey]: { size: 50 * 1024 * 1024, type: 'image/png' } } });

    expect(await reportIssue(deps, await linked(), String(owner), { repository: 'acme/app', title: 'x', imageKeys: [imageKey] })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { image: 'The image is larger than 10 MB.' } },
    });
    expect(created).toEqual([]);
  });

  it('BR-63: says when the token may not open issues, and when the issue could not join the GitHub Project', async () => {
    const projectId = await linked();
    const refused = fakes({ createFails: true });
    expect(await reportIssue(refused.deps, projectId, String(owner), { repository: 'acme/app', title: 'x' })).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect(await testDb().selectFrom('issueReports').selectAll().execute()).toEqual([]);

    const notAdded = fakes({ addFails: true });
    expect(await reportIssue(notAdded.deps, projectId, String(owner), { repository: 'acme/app', title: 'x' })).toMatchObject({ ok: true, value: { onProject: false } });
  });
});
