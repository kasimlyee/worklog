import { describe, expect, it } from 'vitest';
import { createSession, findSession } from '#src/server/auth/sessions.ts';
import { fakeGitHub } from '#tests/fixtures/github.ts';
import { testDb } from '#tests/setup/test-db.ts';
import { findAccount, inviteMember, listMembers, listOrgCandidates, removeMember, type MemberDeps } from './members.ts';

const owner = 42;
const users = [{ id: 77, login: 'Sam-Dev', name: 'Sam Okello' }, { id: owner, login: 'kasim', name: 'Kasim' }, { id: 78, login: 'lee' }];
const deps = (orgMembers: Parameters<typeof fakeGitHub>[2] = users): MemberDeps => ({
  db: testDb(),
  github: fakeGitHub(undefined, users, orgMembers),
  ownerUserId: owner,
  orgs: ['acme'],
});

describe('members', () => {
  it('BR-62: an invite stores the GitHub account id and its login as GitHub spells it', async () => {
    const result = await inviteMember(deps(), { githubLogin: ' sam-dev ' });

    expect(result.ok).toBe(true);
    expect(await testDb().selectFrom('members').select(['githubUserId', 'githubLogin']).execute()).toEqual([{ githubUserId: '77', githubLogin: 'Sam-Dev' }]);
    expect((await listMembers(testDb())).map((member) => member.githubLogin)).toEqual(['Sam-Dev']);
  });

  it.each([
    ['an empty login', '', 'Enter their GitHub login.'],
    ['a login with other characters', 'sam dev', 'A GitHub login has only letters, digits and dashes.'],
    ['an unknown login', 'nobody', 'No GitHub account has this login.'],
    ['the owner', 'kasim', 'This is the owner’s account.'],
  ])('BR-62: refuses %s', async (_label, githubLogin, message) => {
    expect(await inviteMember(deps(), { githubLogin })).toEqual({ ok: false, error: { code: 'invalid', fieldErrors: { githubLogin: message } } });
    expect(await testDb().selectFrom('members').selectAll().execute()).toEqual([]);
  });

  it('BR-62: refuses a second invite of the same account', async () => {
    await inviteMember(deps(), { githubLogin: 'sam-dev' });

    expect(await inviteMember(deps(), { githubLogin: 'SAM-DEV' })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { githubLogin: 'This account is already a member.' } },
    });
  });

  it('BR-62: offers the organisation’s people by name, marking the owner and those already invited', async () => {
    await inviteMember(deps(), { githubLogin: 'sam-dev' });

    const { candidates, problem } = await listOrgCandidates(deps());

    expect(problem).toBeNull();
    expect(candidates.map(({ login, name, standing }) => ({ login, name, standing }))).toEqual([
      { login: 'kasim', name: 'Kasim', standing: 'owner' },
      { login: 'lee', name: null, standing: 'invitable' },
      { login: 'Sam-Dev', name: 'Sam Okello', standing: 'member' },
    ]);
    expect(candidates[0]?.avatarUrl).toBe(`https://avatars.githubusercontent.com/u/${String(owner)}`);
  });

  it('BR-62: explains when the token may not list the organisation’s members', async () => {
    expect(await listOrgCandidates(deps('forbidden'))).toEqual({
      candidates: [],
      problem: 'Worklog’s GitHub token cannot list the organisation’s members (it needs organisation Members: read).',
    });
  });

  it('BR-62: looks a login up so the owner sees who it is before inviting', async () => {
    expect(await findAccount(deps(), { githubLogin: ' sam-dev ' })).toMatchObject({
      ok: true, value: { login: 'Sam-Dev', name: 'Sam Okello', profileUrl: 'https://github.com/Sam-Dev', standing: 'invitable' },
    });
    expect(await findAccount(deps(), { githubLogin: 'nobody' })).toEqual({
      ok: false, error: { code: 'invalid', fieldErrors: { githubLogin: 'No GitHub account has this login.' } },
    });
    expect(await testDb().selectFrom('members').selectAll().execute()).toEqual([]);
  });

  it('BR-62: removing a member signs them out', async () => {
    const invited = await inviteMember(deps(), { githubLogin: 'sam-dev' });
    const { token } = await createSession(testDb(), 77, new Date());

    expect(await removeMember(testDb(), invited.ok ? invited.value.id : '')).toMatchObject({ ok: true });
    await expect(findSession(testDb(), token, new Date(), owner)).resolves.toBeNull();
    expect(await removeMember(testDb(), invited.ok ? invited.value.id : '')).toEqual({ ok: false, error: { code: 'not_found' } });
  });
});
