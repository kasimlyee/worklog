import { describe, expect, it } from 'vitest';
import { err, ok } from '#src/lib/result.ts';
import { isoDate } from '#src/server/domain/calendar.ts';
import type { GitHubIssue, ProjectFields } from '#src/server/domain/github-work.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import type { ItemFieldValue, WorkClient } from '#src/server/github/work.ts';
import { aPerson, aProject } from '#tests/fixtures/builders.ts';
import { fakeGitHub } from '#tests/fixtures/github.ts';
import { testDb } from '#tests/setup/test-db.ts';
import { syncProjects } from './github-sync.ts';
import { scheduleWaitingIssue, type WaitingIssueDeps } from './waiting-issues.ts';

const noFields: ProjectFields = { status: null, area: null, priority: null, startDate: null, targetDate: null, week: null };
const url = 'https://github.com/acme/app/issues/7';

/** A GitHub that keeps one issue: assigning and setting fields change what the next sync reads. */
function fakeGithubWith(options: { readonly dropAssignee?: boolean; readonly notOnProject?: boolean } = {}) {
  let issue: GitHubIssue = {
    id: 'I_7', url, owner: 'acme', repo: 'app', number: 7, title: 'Camera zoom', body: 'Zoom is missing.', open: true,
    createdAt: '2026-12-21T07:00:00Z', closedAt: null, assignees: [], type: null, fields: noFields,
  };
  const assigned: string[] = [];
  const fieldsSet: (readonly ItemFieldValue[])[] = [];
  const github: GitHubClient = {
    ...fakeGitHub(),
    addAssignees: (_repository, _number, logins) => {
      assigned.push(...logins);
      if (options.dropAssignee !== true) {
        issue = { ...issue, assignees: [...issue.assignees, ...logins] };
      }
      return Promise.resolve(ok(issue.assignees));
    },
  };
  const work: WorkClient = {
    fetchProject: () => Promise.resolve(ok({ title: 'App', repositories: [{ owner: 'acme', repo: 'app' }], issues: [issue] })),
    fetchMergedPullRequests: () => Promise.resolve(ok([])),
    fetchReleases: () => Promise.resolve(ok([])),
    fetchRepository: (owner, repo) => Promise.resolve(ok({ owner, repo })),
    fetchProjectRepositories: () => Promise.resolve(ok([{ owner: 'acme', repo: 'app' }])),
    findProjectItem: () => Promise.resolve(ok(options.notOnProject === true ? null : 'PVTI_7')),
    setItemFields: (_owner, _number, _item, values) => {
      fieldsSet.push(values);
      for (const value of values) {
        issue = {
          ...issue,
          fields: 'date' in value ? { ...issue.fields, targetDate: value.date } : { ...issue.fields, priority: value.option },
        };
      }
      return Promise.resolve(ok(values.map((value) => value.field)));
    },
  };
  const deps: WaitingIssueDeps = { db: testDb(), github, work, timeZone: 'Africa/Kampala', now: () => new Date('2026-12-22T10:00:00Z') };
  return { deps, assigned, fieldsSet };
}

async function waitingProject(deps: WaitingIssueDeps): Promise<string> {
  const project = await aProject(testDb(), { githubOwner: 'acme', githubProjectNumber: 2, githubSince: isoDate('2026-12-18') });
  await aPerson(testDb(), { name: 'Sam', githubLogin: 'sam-dev' });
  await syncProjects(deps, { projectId: project.id });
  return project.id;
}

describe('scheduling a waiting issue', () => {
  it('BR-54: assigns it, sets its Target date and Priority on GitHub, then copies it at once', async () => {
    const { deps, assigned, fieldsSet } = fakeGithubWith();
    const projectId = await waitingProject(deps);

    const result = await scheduleWaitingIssue(deps, projectId, { url, assignee: 'Sam-Dev', targetDate: '2026-12-30', priority: 'high' });

    expect(result).toEqual({ ok: true, value: { assigned: true, dated: true, prioritised: true, copied: true } });
    expect(assigned).toEqual(['sam-dev']);
    expect(fieldsSet).toEqual([[{ field: 'Target date', date: '2026-12-30' }, { field: 'Priority', option: 'high' }]]);
    expect(await testDb().selectFrom('issues').select(['title', 'deadline', 'priority']).where('githubId', '=', 'I_7').execute()).toEqual([
      { title: 'Camera zoom', deadline: '2026-12-30', priority: 'high' },
    ]);
  });

  it('BR-54: says when GitHub dropped the assignee, and the issue keeps waiting', async () => {
    const { deps } = fakeGithubWith({ dropAssignee: true });
    const projectId = await waitingProject(deps);

    expect(await scheduleWaitingIssue(deps, projectId, { url, assignee: 'sam-dev', targetDate: '2026-12-30' })).toEqual({
      ok: true, value: { assigned: false, dated: true, prioritised: null, copied: false },
    });
  });

  it('BR-54: no field is set when the issue is not on the GitHub Project', async () => {
    const { deps, fieldsSet } = fakeGithubWith({ notOnProject: true });
    const projectId = await waitingProject(deps);

    expect(await scheduleWaitingIssue(deps, projectId, { url, targetDate: '2026-12-30' })).toMatchObject({ ok: true, value: { dated: false, copied: false } });
    expect(fieldsSet).toEqual([]);
  });

  it.each([
    ['an issue the sync is not waiting on', { url: 'https://github.com/acme/app/issues/99', assignee: 'sam-dev' }, { code: 'conflict' }],
    ['nothing to set', { url }, { code: 'invalid', fieldErrors: { assignee: 'Choose an assignee, a Target date or a priority.' } }],
    ['an assignee who is not a person with a GitHub login', { url, assignee: 'stranger' }, { code: 'invalid', fieldErrors: { assignee: 'Choose someone from the list.' } }],
    ['a date that is not a date', { url, targetDate: '2026-02-30' }, { code: 'invalid', fieldErrors: { targetDate: 'Enter a date.' } }],
  ])('BR-54: refuses %s and changes nothing on GitHub', async (_label, input, error) => {
    const { deps, assigned, fieldsSet } = fakeGithubWith();
    const projectId = await waitingProject(deps);

    expect(await scheduleWaitingIssue(deps, projectId, input)).toMatchObject({ ok: false, error });
    expect(assigned).toEqual([]);
    expect(fieldsSet).toEqual([]);
  });

  it('BR-54: explains when the token may not assign issues', async () => {
    const { deps } = fakeGithubWith();
    const projectId = await waitingProject(deps);
    const refusing = { ...deps, github: { ...deps.github, addAssignees: () => Promise.resolve(err('forbidden' as const)) } };

    expect(await scheduleWaitingIssue(refusing, projectId, { url, assignee: 'sam-dev' })).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });
});
