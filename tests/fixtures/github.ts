import { vi } from 'vitest';
import { err, ok } from '#src/lib/result.ts';
import type { GitHubAccount, GitHubClient, GitHubUser, PullRequestData } from '#src/server/github/client.ts';
import type { PullRequestDeps } from '#src/server/services/pull-requests.ts';
import type { Db } from '#src/server/db/client.ts';

/**
 * A GitHub client that answers every PR with the given data (default: an open PR titled by
 * number), and knows only the given users (by login, case ignored). `orgMembers` are every
 * organisation's members, or 'forbidden' when the token may not list them.
 */
export function fakeGitHub(
  data?: PullRequestData,
  users: readonly (GitHubUser & { readonly name?: string })[] = [],
  orgMembers: readonly GitHubUser[] | 'forbidden' = [],
): GitHubClient & { readonly fetchPullRequest: ReturnType<typeof vi.fn> } {
  const account = (user: GitHubUser, name: string | null): GitHubAccount => ({
    id: user.id,
    login: user.login,
    name,
    avatarUrl: `https://avatars.githubusercontent.com/u/${String(user.id)}`,
    profileUrl: `https://github.com/${user.login}`,
  });
  return {
    fetchPullRequest: vi.fn((ref: { readonly number: number }) =>
      Promise.resolve(ok(data ?? { title: `PR ${String(ref.number)}`, state: 'open' as const })),
    ),
    createIssue: () => Promise.resolve(err('forbidden' as const)),
    addIssueToProject: () => Promise.resolve(err('forbidden' as const)),
    addComment: () => Promise.resolve(err('forbidden' as const)),
    setIssueType: () => Promise.resolve(err('forbidden' as const)),
    fetchUser: (login: string) => {
      const user = users.find((known) => known.login.toLowerCase() === login.toLowerCase());
      return Promise.resolve(user === undefined ? err('not_found_or_no_access' as const) : ok(account(user, user.name ?? null)));
    },
    addAssignees: () => Promise.resolve(err('forbidden' as const)),
    listOrgMembers: () =>
      Promise.resolve(orgMembers === 'forbidden' ? err('forbidden' as const) : ok(orgMembers.map((member) => account(member, null)))),
  };
}

export function prDeps(db: Db, github: GitHubClient = fakeGitHub()): PullRequestDeps {
  return { db, github, allowedOrgs: ['acme'], now: () => new Date('2026-11-10T08:00:00Z') };
}
