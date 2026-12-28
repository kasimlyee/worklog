import { describe, expect, it, vi } from 'vitest';
import { anyInstanceOf } from '#tests/fixtures/matchers.ts';
import { createGitHubClient } from './client.ts';
import { badCredentials, closedPull, forbidden, mergedPull, notFound, openPull } from './fixtures/recorded.ts';

const ref = { owner: 'acme', repo: 'app', number: 1 } as const;

function clientReturning(response: Response | Error): { client: ReturnType<typeof createGitHubClient>; fetchMock: ReturnType<typeof vi.fn> } {
  const fetchMock = vi.fn(() => (response instanceof Error ? Promise.reject(response) : Promise.resolve(response)));
  return { client: createGitHubClient({ fetch: fetchMock, apiUrl: 'https://api.github.com', token: 'tok' }), fetchMock };
}

describe('GitHub client', () => {
  it('requests the PR with token, API version and a timeout', async () => {
    const { client, fetchMock } = clientReturning(Response.json(openPull));

    await client.fetchPullRequest(ref);

    expect(fetchMock).toHaveBeenCalledWith('https://api.github.com/repos/acme/app/pulls/1', {
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer tok', 'X-GitHub-Api-Version': '2022-11-28' },
      signal: anyInstanceOf(AbortSignal),
      cache: 'no-store',
    });
  });

  it.each([
    ['open', openPull, { title: 'Add sign-in page', state: 'open' }],
    ['merged', mergedPull, { title: 'Fix rounding in invoice totals', state: 'merged' }],
    ['closed', closedPull, { title: 'Experiment: new cache', state: 'closed' }],
  ])('BR-23: maps a %s PR', async (_label, body, expected) => {
    const { client } = clientReturning(Response.json(body));

    expect(await client.fetchPullRequest(ref)).toEqual({ ok: true, value: expected });
  });

  it('truncates an over-long title to the stored limit', async () => {
    const { client } = clientReturning(Response.json({ ...openPull, title: 'x'.repeat(600) }));

    const result = await client.fetchPullRequest(ref);

    expect(result.ok && result.value.title).toHaveLength(500);
  });

  it.each([
    ['404', Response.json(notFound, { status: 404 }), 'not_found_or_no_access'],
    ['401', Response.json(badCredentials, { status: 401 }), 'unauthorized'],
    ['403', Response.json(forbidden, { status: 403 }), 'forbidden'],
    ['403 rate limit', Response.json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }), 'rate_limited'],
    ['429', Response.json({}, { status: 429 }), 'rate_limited'],
    ['500', new Response('oops', { status: 500 }), 'invalid_response'],
    ['malformed JSON', new Response('{not json', { status: 200 }), 'invalid_response'],
    ['unexpected shape', Response.json({ title: '', state: 'weird' }), 'invalid_response'],
    ['timeout', new DOMException('The operation timed out.', 'TimeoutError'), 'timeout'],
    ['network failure', new TypeError('fetch failed'), 'network'],
  ])('BR-26: maps %s to a typed error', async (_label, response, code) => {
    const { client } = clientReturning(response);

    expect(await client.fetchPullRequest(ref)).toEqual({ ok: false, error: code });
  });

  it('BR-62: looks up a GitHub account by login', async () => {
    const { client, fetchMock } = clientReturning(
      Response.json({ id: 77, login: 'Sam-Dev', name: 'Sam', avatar_url: 'https://avatars.githubusercontent.com/u/77?v=4', html_url: 'https://github.com/Sam-Dev' }),
    );

    expect(await client.fetchUser('sam-dev')).toEqual({
      ok: true,
      value: { id: 77, login: 'Sam-Dev', name: 'Sam', avatarUrl: 'https://avatars.githubusercontent.com/u/77?v=4', profileUrl: 'https://github.com/Sam-Dev' },
    });
    expect(fetchMock).toHaveBeenCalledWith('https://api.github.com/users/sam-dev', expect.objectContaining({ cache: 'no-store' }));
  });

  it('BR-62: shows an avatar only from GitHub’s avatar host, and no name when it is blank', async () => {
    const { client } = clientReturning(Response.json({ id: 77, login: 'sam', name: ' ', avatar_url: 'https://evil.example/a.png', html_url: 'https://github.com/sam' }));

    expect(await client.fetchUser('sam')).toMatchObject({ ok: true, value: { name: null, avatarUrl: null } });
  });

  it('BR-62: lists an organisation’s members page by page', async () => {
    const member = (id: number) => ({ id, login: `m${String(id)}`, avatar_url: `https://avatars.githubusercontent.com/u/${String(id)}`, html_url: `https://github.com/m${String(id)}` });
    const pages = [Array.from({ length: 100 }, (_, i) => member(i + 1)), [member(101)]];
    const fetchMock = vi.fn(() => Promise.resolve(Response.json(pages.shift() ?? [])));
    const client = createGitHubClient({ fetch: fetchMock, apiUrl: 'https://api.github.com', token: 'tok' });

    const result = await client.listOrgMembers('acme');

    expect(result.ok && result.value.length).toBe(101);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith('https://api.github.com/orgs/acme/members?per_page=100&page=2', expect.objectContaining({ cache: 'no-store' }));
  });

  it('BR-62: an unknown login is not found', async () => {
    const { client } = clientReturning(new Response('{}', { status: 404 }));

    expect(await client.fetchUser('nobody-here')).toEqual({ ok: false, error: 'not_found_or_no_access' });
  });

  it('BR-63: opens an issue with an assignee and returns who GitHub assigned', async () => {
    const { client, fetchMock } = clientReturning(
      Response.json({ id: 9001, number: 12, html_url: 'https://github.com/acme/app/issues/12', assignees: [{ login: 'sam-dev' }], type: { name: 'Bug' } }, { status: 201 }),
    );

    expect(await client.createIssue({ owner: 'acme', repo: 'app' }, { title: 'x', body: 'y', assignees: ['sam-dev'], type: 'Bug' })).toEqual({
      ok: true, value: { id: 9001, number: 12, url: 'https://github.com/acme/app/issues/12', assignees: ['sam-dev'], type: 'Bug' },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/acme/app/issues',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ title: 'x', body: 'y', assignees: ['sam-dev'], type: 'Bug' }) }),
    );
  });

  it('BR-54: adds an assignee to an issue and returns who is assigned', async () => {
    const { client, fetchMock } = clientReturning(Response.json({ number: 7, assignees: [{ login: 'ali' }, { login: 'sam-dev' }] }, { status: 201 }));

    expect(await client.addAssignees({ owner: 'acme', repo: 'app' }, 7, ['sam-dev'])).toEqual({ ok: true, value: ['ali', 'sam-dev'] });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/acme/app/issues/7/assignees',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ assignees: ['sam-dev'] }) }),
    );
  });

  it('BR-63: adding an issue to a GitHub Project returns the item’s node id', async () => {
    const { client, fetchMock } = clientReturning(Response.json({ id: 17, node_id: 'PVTI_item', content_type: 'Issue' }, { status: 201 }));

    expect(await client.addIssueToProject('acme', 2, 9001)).toEqual({ ok: true, value: 'PVTI_item' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/orgs/acme/projectsV2/2/items',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ type: 'Issue', id: 9001 }) }),
    );
  });

  it('BR-64: comments on an issue', async () => {
    const { client, fetchMock } = clientReturning(Response.json({ id: 5 }, { status: 201 }));

    expect(await client.addComment({ owner: 'acme', repo: 'app' }, 7, 'Also opened in: x')).toEqual({ ok: true, value: null });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/acme/app/issues/7/comments',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ body: 'Also opened in: x' }) }),
    );
  });

  it('BR-64: sets an issue type with PATCH and returns the type GitHub kept', async () => {
    const { client, fetchMock } = clientReturning(Response.json({ number: 41, type: { name: 'Bug' } }));

    expect(await client.setIssueType({ owner: 'acme', repo: 'api' }, 41, 'Bug')).toEqual({ ok: true, value: 'Bug' });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/acme/api/issues/41',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ type: 'Bug' }) }),
    );
  });
});
