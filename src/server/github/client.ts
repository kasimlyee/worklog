import 'server-only';
import * as z from 'zod';
import { err, ok, type Result } from '#src/lib/result.ts';
import type { PrState } from '#src/server/db/types.ts';
import type { PrRef } from '#src/server/domain/pull-request-url.ts';

export type GitHubErrorCode =
  | 'not_found_or_no_access'
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'timeout'
  | 'network'
  | 'invalid_response';

export type PullRequestData = { readonly title: string; readonly state: PrState };

export type GitHubUser = { readonly id: number; readonly login: string };

/** BR-62: an account as the owner sees it before inviting: who it is, not just a login. */
export type GitHubAccount = GitHubUser & { readonly name: string | null; readonly avatarUrl: string | null; readonly profileUrl: string };

export type CreatedIssue = {
  readonly id: number;
  readonly number: number;
  readonly url: string;
  /** Who GitHub actually assigned: it drops logins without access to the repository. */
  readonly assignees: readonly string[];
  /** The issue type GitHub set (it drops one it cannot set), or null. */
  readonly type: string | null;
};

type RepoRef = { readonly owner: string; readonly repo: string };

export type GitHubClient = {
  readonly fetchPullRequest: (ref: PrRef) => Promise<Result<PullRequestData, GitHubErrorCode>>;
  /** BR-62: a GitHub account by its login, for an invite. */
  readonly fetchUser: (login: string) => Promise<Result<GitHubAccount, GitHubErrorCode>>;
  /** BR-54: adds assignees to an issue; returns who is assigned after (GitHub drops logins without access). */
  readonly addAssignees: (
    repository: { readonly owner: string; readonly repo: string },
    number: number,
    logins: readonly string[],
  ) => Promise<Result<readonly string[], GitHubErrorCode>>;
  /** BR-64: comments on an issue (the token needs Issues: write). */
  readonly addComment: (repository: RepoRef, number: number, body: string) => Promise<Result<null, GitHubErrorCode>>;
  /** BR-64: sets an issue's type by name; returns the type GitHub kept, or null. */
  readonly setIssueType: (repository: RepoRef, number: number, type: string) => Promise<Result<string | null, GitHubErrorCode>>;
  /** BR-62: an organisation's members (the token needs organisation Members: read). */
  readonly listOrgMembers: (org: string) => Promise<Result<readonly GitHubAccount[], GitHubErrorCode>>;
  /** BR-63: opens an issue (the token needs Issues: write on the repository). */
  readonly createIssue: (
    repository: { readonly owner: string; readonly repo: string },
    issue: { readonly title: string; readonly body: string; readonly assignees?: readonly string[]; readonly type?: string },
  ) => Promise<Result<CreatedIssue, GitHubErrorCode>>;
  /**
   * BR-63: puts an issue on an organisation's GitHub Project (the token needs Projects: write).
   * Returns the project item's node id, for setting its fields.
   */
  readonly addIssueToProject: (org: string, projectNumber: number, issueId: number) => Promise<Result<string, GitHubErrorCode>>;
};

type ClientOptions = {
  readonly fetch: typeof fetch;
  readonly apiUrl: string;
  readonly token: string;
  readonly timeoutMs?: number;
};

const apiVersion = '2022-11-28';

const pullResponse = z.object({
  title: z.string().trim().min(1).transform((title) => title.slice(0, 500)),
  state: z.enum(['open', 'closed']),
  merged_at: z.string().nullable(),
});

const createdIssueResponse = z.object({
  id: z.number().int().positive(),
  number: z.number().int().positive(),
  html_url: z.url(),
  assignees: z.array(z.object({ login: z.string() })).default([]),
  type: z.object({ name: z.string() }).nullish(),
});

const projectItemResponse = z.object({ node_id: z.string().min(1) });

const assigneesResponse = z.object({ assignees: z.array(z.object({ login: z.string() })) });

const issueTypeResponse = z.object({ type: z.object({ name: z.string() }).nullish() });

// Avatars are shown only from GitHub's avatar host, the one the CSP allows.
const avatarUrl = z
  .string()
  .nullish()
  .transform((url) => (url?.startsWith('https://avatars.githubusercontent.com/') === true ? url : null));

const userResponse = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1).max(39),
  name: z.string().nullish().transform((name) => (name === undefined || name === null || name.trim() === '' ? null : name.trim().slice(0, 100))),
  avatar_url: avatarUrl,
  html_url: z.url(),
});

const orgMembersResponse = z.array(userResponse.omit({ name: true }));

/** Org members per page, and how many pages at most (GitHub allows 100 per page). */
const membersPerPage = 100;
const maxMemberPages = 5;

function statusError(response: Response): GitHubErrorCode {
  switch (response.status) {
    case 401:
      return 'unauthorized';
    case 404:
      return 'not_found_or_no_access';
    case 429:
      return 'rate_limited';
    case 403:
      return response.headers.get('x-ratelimit-remaining') === '0' ? 'rate_limited' : 'forbidden';
    default:
      return 'invalid_response';
  }
}

/** docs/02 §8: one GET per PR, validated; `fetch` is injected so tests never call GitHub. */
export function createGitHubClient({ fetch: fetchImpl, apiUrl, token, timeoutMs = 5000 }: ClientOptions): GitHubClient {
  async function getJson(path: string, post?: unknown, method: 'POST' | 'PATCH' = 'POST'): Promise<Result<unknown, GitHubErrorCode>> {
    let response: Response;
    try {
      response = await fetchImpl(`${apiUrl}${path}`, {
        ...(post === undefined ? {} : { method, body: JSON.stringify(post) }),
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': apiVersion,
          ...(post === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      });
    } catch (error) {
      return err(error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'network');
    }
    if (!response.ok) {
      return err(statusError(response));
    }
    try {
      return ok((await response.json()) as unknown);
    } catch {
      return err('invalid_response');
    }
  }

  return {
    createIssue: async ({ owner, repo }, issue) => {
      const body = await getJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`, issue);
      if (!body.ok) {
        return body;
      }
      const parsed = createdIssueResponse.safeParse(body.value);
      return parsed.success
        ? ok({
            id: parsed.data.id,
            number: parsed.data.number,
            url: parsed.data.html_url,
            assignees: parsed.data.assignees.map((user) => user.login),
            type: parsed.data.type?.name ?? null,
          })
        : err('invalid_response');
    },

    addIssueToProject: async (org, projectNumber, issueId) => {
      const body = await getJson(`/orgs/${encodeURIComponent(org)}/projectsV2/${String(projectNumber)}/items`, { type: 'Issue', id: issueId });
      if (!body.ok) {
        return body;
      }
      const parsed = projectItemResponse.safeParse(body.value);
      return parsed.success ? ok(parsed.data.node_id) : err('invalid_response');
    },

    fetchUser: async (login) => {
      const body = await getJson(`/users/${encodeURIComponent(login)}`);
      if (!body.ok) {
        return body;
      }
      const parsed = userResponse.safeParse(body.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const { id, login: userLogin, name, avatar_url: avatar, html_url: profileUrl } = parsed.data;
      return ok({ id, login: userLogin, name, avatarUrl: avatar, profileUrl });
    },

    addAssignees: async ({ owner, repo }, number, logins) => {
      const body = await getJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${String(number)}/assignees`, { assignees: logins });
      if (!body.ok) {
        return body;
      }
      const parsed = assigneesResponse.safeParse(body.value);
      return parsed.success ? ok(parsed.data.assignees.map((user) => user.login)) : err('invalid_response');
    },

    addComment: async ({ owner, repo }, number, text) => {
      const body = await getJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${String(number)}/comments`, { body: text });
      return body.ok ? ok(null) : body;
    },

    setIssueType: async ({ owner, repo }, number, type) => {
      const body = await getJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${String(number)}`, { type }, 'PATCH');
      if (!body.ok) {
        return body;
      }
      const parsed = issueTypeResponse.safeParse(body.value);
      return parsed.success ? ok(parsed.data.type?.name ?? null) : err('invalid_response');
    },

    listOrgMembers: async (org) => {
      const members: GitHubAccount[] = [];
      for (let page = 1; page <= maxMemberPages; page += 1) {
        const body = await getJson(`/orgs/${encodeURIComponent(org)}/members?per_page=${String(membersPerPage)}&page=${String(page)}`);
        if (!body.ok) {
          return body;
        }
        const parsed = orgMembersResponse.safeParse(body.value);
        if (!parsed.success) {
          return err('invalid_response');
        }
        members.push(...parsed.data.map((user) => ({ id: user.id, login: user.login, name: null, avatarUrl: user.avatar_url, profileUrl: user.html_url })));
        if (parsed.data.length < membersPerPage) {
          break;
        }
      }
      return ok(members);
    },

    fetchPullRequest: async ({ owner, repo, number }) => {
      const body = await getJson(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${String(number)}`);
      if (!body.ok) {
        return body;
      }
      const parsed = pullResponse.safeParse(body.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const { title, state, merged_at: mergedAt } = parsed.data;
      return ok({ title, state: mergedAt === null ? state : 'merged' });
    },
  };
}
