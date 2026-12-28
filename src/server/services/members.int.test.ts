import { describe, expect, it } from 'vitest';
import { createSession, findSession } from '#src/server/auth/sessions.ts';
import { fakeGitHub } from '#tests/fixtures/github.ts';
import { testDb } from '#tests/setup/test-db.ts';
import { inviteMember, listMembers, removeMember, type MemberDeps } from './members.ts';

const owner = 42;
const deps = (): MemberDeps => ({
  db: testDb(),
  github: fakeGitHub(undefined, [{ id: 77, login: 'Sam-Dev' }, { id: owner, login: 'kasim' }]),
  ownerUserId: owner,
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

  it('BR-62: removing a member signs them out', async () => {
    const invited = await inviteMember(deps(), { githubLogin: 'sam-dev' });
    const { token } = await createSession(testDb(), 77, new Date());

    expect(await removeMember(testDb(), invited.ok ? invited.value.id : '')).toMatchObject({ ok: true });
    await expect(findSession(testDb(), token, new Date(), owner)).resolves.toBeNull();
    expect(await removeMember(testDb(), invited.ok ? invited.value.id : '')).toEqual({ ok: false, error: { code: 'not_found' } });
  });
});
