import 'server-only';
import * as z from 'zod';
import { err, ok, type Result } from '#src/lib/result.ts';
import { parseIsoDate, type IsoDate } from '#src/server/domain/calendar.ts';
import type { GitHubIssue, GitHubPullRequest, GitHubRelease, ProjectFields, RepoName } from '#src/server/domain/github-work.ts';
import type { GitHubErrorCode } from './client.ts';

/*
 * BR-51: reads a GitHub Project (its issues and their field values, and its linked
 * repositories) and the pull requests merged in those repositories. Read-only GraphQL;
 * every answer is validated. `fetch` is injected so tests never call GitHub.
 */

export type ProjectSnapshot = {
  readonly title: string;
  readonly repositories: readonly { readonly owner: string; readonly repo: string }[];
  readonly issues: readonly GitHubIssue[];
};

export type IssueRef = { readonly owner: string; readonly repo: string; readonly number: number };

export type IssueDetails = { readonly id: string; readonly databaseId: number; readonly title: string; readonly body: string; readonly type: string | null };

/** Where a transferred issue now lives. */
export type MovedIssue = IssueRef & { readonly databaseId: number; readonly url: string; readonly type: string | null };

export type ItemFieldValue =
  | { readonly field: string; readonly date: IsoDate }
  | { readonly field: string; readonly option: string };

export type WorkClient = {
  readonly fetchProject: (owner: string, number: number) => Promise<Result<ProjectSnapshot, GitHubErrorCode>>;
  readonly fetchMergedPullRequests: (
    owner: string,
    repo: string,
    since: IsoDate,
  ) => Promise<Result<readonly GitHubPullRequest[], GitHubErrorCode>>;
  /** BR-59: releases published on or after `since`, newest first. */
  readonly fetchReleases: (owner: string, repo: string, since: IsoDate) => Promise<Result<readonly GitHubRelease[], GitHubErrorCode>>;
  /** BR-63: the repositories linked to a GitHub Project, without its items. */
  readonly fetchProjectRepositories: (owner: string, number: number) => Promise<Result<readonly RepoName[], GitHubErrorCode>>;
  /** BR-61: a repository's current name (GitHub follows renames), or null when it is gone. */
  readonly fetchRepository: (owner: string, repo: string) => Promise<Result<RepoName | null, GitHubErrorCode>>;
  /**
   * BR-63: sets fields on a project item: a date field to a date, a single-select field to the
   * option with that name (names compared without case). Returns the names of the fields set;
   * a field or option the project lacks is skipped. The token needs Projects: write.
   */
  /** BR-64: an issue's text and type, for opening a linked copy in another repository; null when gone. */
  readonly fetchIssue: (issue: IssueRef) => Promise<Result<IssueDetails | null, GitHubErrorCode>>;
  /** BR-64: moves an open issue to another repository of the same owner. */
  readonly transferIssue: (issue: IssueRef, target: RepoName) => Promise<Result<MovedIssue, GitHubErrorCode>>;
  /** BR-54: the issue's item on the given organisation's GitHub Project, or null when it is not on it. */
  readonly findProjectItem: (
    issue: { readonly owner: string; readonly repo: string; readonly number: number },
    project: { readonly owner: string; readonly number: number },
  ) => Promise<Result<string | null, GitHubErrorCode>>;
  readonly setItemFields: (owner: string, number: number, itemId: string, values: readonly ItemFieldValue[]) => Promise<Result<readonly string[], GitHubErrorCode>>;
};

type ClientOptions = {
  readonly fetch: typeof fetch;
  readonly apiUrl: string;
  readonly token: string;
  readonly timeoutMs?: number;
};

const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() });
const login = z.object({ login: z.string() });
// A select, date or iteration value with its field's name; other kinds come back empty.
const fieldValue = z.object({
  name: z.string().optional(),
  date: z.string().optional(),
  startDate: z.string().optional(),
  field: z.object({ name: z.string() }).nullish(),
});

const issueContent = z.object({
  __typename: z.literal('Issue'),
  id: z.string(),
  url: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  state: z.enum(['OPEN', 'CLOSED']),
  createdAt: z.string(),
  closedAt: z.string().nullable(),
  repository: z.object({ name: z.string(), owner: login }),
  assignees: z.object({ nodes: z.array(login) }),
  issueType: z.object({ name: z.string() }).nullish(),
});

const projectItem = z.object({
  content: z.union([issueContent, z.looseObject({ __typename: z.string() }), z.null()]),
  fieldValues: z.object({ nodes: z.array(fieldValue.nullable()) }),
});

const projectPage = z.object({
  organization: z
    .object({
      projectV2: z
        .object({
          title: z.string(),
          repositories: z.object({ nodes: z.array(z.object({ name: z.string(), owner: login })) }),
          items: z.object({ pageInfo, nodes: z.array(projectItem.nullable()) }),
        })
        .nullable(),
    })
    .nullable(),
});

const pullRequestNode = z.object({
  id: z.string(),
  url: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  mergedAt: z.string(),
  headRefName: z.string(),
  author: z.object({ __typename: z.string(), login: z.string() }).nullable(),
  repository: z.object({ name: z.string(), owner: login }),
  closingIssuesReferences: z.object({ nodes: z.array(z.object({ url: z.string() })) }),
});

const searchPage = z.object({
  search: z.object({ pageInfo, nodes: z.array(z.union([pullRequestNode, z.looseObject({})])) }),
});

const releaseNode = z.object({
  id: z.string(),
  tagName: z.string(),
  description: z.string().nullable(),
  publishedAt: z.string().nullable(),
  isDraft: z.boolean(),
  url: z.string(),
});

const releasesPage = z.object({
  repository: z
    .object({ releases: z.object({ pageInfo, nodes: z.array(releaseNode.nullable()) }) })
    .nullable(),
});

const repositoryPage = z.object({ repository: z.object({ name: z.string(), owner: login }).nullable() });

const graphQlAnswer = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ type: z.string().optional(), message: z.string() })).optional(),
});

const projectQuery = `query($owner: String!, $number: Int!, $after: String) {
  organization(login: $owner) {
    projectV2(number: $number) {
      title
      repositories(first: 50) { nodes { name owner { login } } }
      items(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          content {
            __typename
            ... on Issue {
              id url number title body state createdAt closedAt
              repository { name owner { login } }
              assignees(first: 10) { nodes { login } }
              issueType { name }
            }
          }
          fieldValues(first: 30) {
            nodes {
              ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { name } } }
              ... on ProjectV2ItemFieldIterationValue { startDate field { ... on ProjectV2FieldCommon { name } } }
            }
          }
        }
      }
    }
  }
}`;

const pullRequestQuery = `query($q: String!, $after: String) {
  search(query: $q, type: ISSUE, first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        id url number title body mergedAt headRefName
        author { __typename login }
        repository { name owner { login } }
        closingIssuesReferences(first: 20) { nodes { url } }
      }
    }
  }
}`;

const releasesQuery = `query($owner: String!, $repo: String!, $after: String) {
  repository(owner: $owner, name: $repo) {
    releases(first: 50, after: $after, orderBy: { field: CREATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { id tagName description publishedAt isDraft url }
    }
  }
}`;

const projectRepositoriesQuery = `query($owner: String!, $number: Int!) {
  organization(login: $owner) { projectV2(number: $number) { repositories(first: 50) { nodes { name owner { login } } } } }
}`;

const projectRepositoriesPage = z.object({
  organization: z
    .object({ projectV2: z.object({ repositories: z.object({ nodes: z.array(z.object({ name: z.string(), owner: login })) }) }).nullable() })
    .nullable(),
});

const projectFieldsQuery = `query($owner: String!, $number: Int!) {
  organization(login: $owner) {
    projectV2(number: $number) {
      id
      fields(first: 50) {
        nodes {
          ... on ProjectV2Field { id name dataType }
          ... on ProjectV2SingleSelectField { id name dataType options { id name } }
        }
      }
    }
  }
}`;

const projectFieldsPage = z.object({
  organization: z
    .object({
      projectV2: z
        .object({
          id: z.string(),
          fields: z.object({
            nodes: z.array(
              z
                .object({
                  id: z.string().optional(),
                  name: z.string().optional(),
                  dataType: z.string().optional(),
                  options: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
                })
                .nullable(),
            ),
          }),
        })
        .nullable(),
    })
    .nullable(),
});

const issueQuery = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) { id databaseId title body issueType { name } }
  }
}`;

const issueNode = z.object({
  id: z.string(),
  databaseId: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  issueType: z.object({ name: z.string() }).nullish(),
});

const issuePage = z.object({ repository: z.object({ issue: issueNode.nullable() }).nullable() });

const repositoryIdQuery = `query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { id } }`;

const repositoryIdPage = z.object({ repository: z.object({ id: z.string() }).nullable() });

const transferMutation = `mutation($issue: ID!, $repository: ID!) {
  transferIssue(input: { issueId: $issue, repositoryId: $repository }) {
    issue { databaseId number url issueType { name } repository { name owner { login } } }
  }
}`;

const transferPage = z.object({
  transferIssue: z.object({
    issue: z.object({
      databaseId: z.number().int().positive(),
      number: z.number().int().positive(),
      url: z.string(),
      issueType: z.object({ name: z.string() }).nullish(),
      repository: z.object({ name: z.string(), owner: login }),
    }),
  }),
});

const projectItemsQuery = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      projectItems(first: 20) { nodes { id project { number owner { ... on Organization { login } } } } }
    }
  }
}`;

const projectItemsPage = z.object({
  repository: z
    .object({
      issue: z
        .object({
          projectItems: z.object({
            nodes: z.array(z.object({ id: z.string(), project: z.object({ number: z.number(), owner: z.object({ login: z.string().optional() }) }) }).nullable()),
          }),
        })
        .nullable(),
    })
    .nullable(),
});

const setFieldMutation = `mutation($project: ID!, $item: ID!, $field: ID!, $value: ProjectV2FieldValue!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: $value }) {
    projectV2Item { id }
  }
}`;

const repositoryQuery = `query($owner: String!, $repo: String!) {
  repository(owner: $owner, name: $repo) { name owner { login } }
}`;

/** The field values notd reads, by the field names in docs/07. */
function fieldsOf(values: readonly (z.infer<typeof fieldValue> | null)[]): ProjectFields {
  const byName = new Map<string, string>();
  for (const value of values) {
    const field = value?.field?.name;
    const raw = value?.name ?? value?.date ?? value?.startDate;
    if (field !== undefined && raw !== undefined) {
      byName.set(field.trim().toLowerCase(), raw);
    }
  }
  const date = (name: string): IsoDate | null => parseIsoDate(byName.get(name) ?? '');
  return {
    status: byName.get('status') ?? null,
    area: byName.get('area') ?? null,
    priority: byName.get('priority') ?? null,
    startDate: date('start date'),
    targetDate: date('target date'),
    week: date('week'),
  };
}

export function createWorkClient({ fetch: fetchImpl, apiUrl, token, timeoutMs = 15_000 }: ClientOptions): WorkClient {
  async function graphql(query: string, variables: Record<string, unknown>): Promise<Result<unknown, GitHubErrorCode>> {
    let response: Response;
    try {
      response = await fetchImpl(`${apiUrl}/graphql`, {
        method: 'POST',
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(timeoutMs),
        cache: 'no-store',
      });
    } catch (error) {
      return err(error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'network');
    }
    if (response.status === 401) {
      return err('unauthorized');
    }
    if (response.status === 403 || response.status === 429) {
      return err(response.headers.get('x-ratelimit-remaining') === '0' || response.status === 429 ? 'rate_limited' : 'forbidden');
    }
    if (!response.ok) {
      return err('invalid_response');
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return err('invalid_response');
    }
    const answer = graphQlAnswer.safeParse(body);
    if (!answer.success) {
      return err('invalid_response');
    }
    const firstError = answer.data.errors?.[0];
    if (firstError !== undefined) {
      return err(firstError.type === 'NOT_FOUND' ? 'not_found_or_no_access' : firstError.type === 'FORBIDDEN' ? 'forbidden' : 'invalid_response');
    }
    return ok(answer.data.data);
  }

  return {
    fetchProject: async (owner, number) => {
      let title = '';
      let repositories: { owner: string; repo: string }[] = [];
      const issues: GitHubIssue[] = [];
      let after: string | null = null;
      do {
        const answer = await graphql(projectQuery, { owner, number, after });
        if (!answer.ok) {
          return answer;
        }
        const parsed = projectPage.safeParse(answer.value);
        if (!parsed.success) {
          return err('invalid_response');
        }
        const project = parsed.data.organization?.projectV2;
        if (project === null || project === undefined) {
          return err('not_found_or_no_access');
        }
        title = project.title;
        repositories = project.repositories.nodes.map((node) => ({ owner: node.owner.login, repo: node.name }));
        for (const item of project.items.nodes) {
          const content = item?.content;
          if (content?.__typename !== 'Issue') {
            continue;
          }
          const issue = issueContent.parse(content);
          issues.push({
            id: issue.id,
            url: issue.url,
            owner: issue.repository.owner.login,
            repo: issue.repository.name,
            number: issue.number,
            title: issue.title,
            body: issue.body,
            open: issue.state === 'OPEN',
            createdAt: issue.createdAt,
            closedAt: issue.closedAt,
            assignees: issue.assignees.nodes.map((node) => node.login),
            type: issue.issueType?.name ?? null,
            fields: fieldsOf(item?.fieldValues.nodes ?? []),
          });
        }
        after = project.items.pageInfo.hasNextPage ? project.items.pageInfo.endCursor : null;
      } while (after !== null);
      return ok({ title, repositories, issues });
    },

    fetchMergedPullRequests: async (owner, repo, since) => {
      const pulls: GitHubPullRequest[] = [];
      let after: string | null = null;
      do {
        const answer = await graphql(pullRequestQuery, { q: `repo:${owner}/${repo} is:pr is:merged merged:>=${since}`, after });
        if (!answer.ok) {
          return answer;
        }
        const parsed = searchPage.safeParse(answer.value);
        if (!parsed.success) {
          return err('invalid_response');
        }
        for (const node of parsed.data.search.nodes) {
          const pr = pullRequestNode.safeParse(node);
          if (!pr.success) {
            continue;
          }
          pulls.push({
            id: pr.data.id,
            url: pr.data.url,
            owner: pr.data.repository.owner.login,
            repo: pr.data.repository.name,
            number: pr.data.number,
            title: pr.data.title,
            body: pr.data.body,
            // A bot's pull request (Dependabot, release-please) is nobody's work.
            author: pr.data.author !== null && pr.data.author.__typename !== 'Bot' ? pr.data.author.login : null,
            mergedAt: pr.data.mergedAt,
            headRef: pr.data.headRefName,
            linkedIssueUrls: pr.data.closingIssuesReferences.nodes.map((node) => node.url),
          });
        }
        after = parsed.data.search.pageInfo.hasNextPage ? parsed.data.search.pageInfo.endCursor : null;
      } while (after !== null);
      return ok(pulls);
    },

    fetchReleases: async (owner, repo, since) => {
      const releases: GitHubRelease[] = [];
      let after: string | null = null;
      do {
        const answer = await graphql(releasesQuery, { owner, repo, after });
        if (!answer.ok) {
          return answer;
        }
        const parsed = releasesPage.safeParse(answer.value);
        if (!parsed.success) {
          return err('invalid_response');
        }
        const page = parsed.data.repository?.releases;
        if (page === undefined) {
          return err('not_found_or_no_access');
        }
        let older = false;
        for (const node of page.nodes) {
          if (node === null || node.isDraft || node.publishedAt === null) {
            continue;
          }
          if (node.publishedAt.slice(0, 10) < since) {
            older = true;
            continue;
          }
          releases.push({
            id: node.id, owner, repo, tagName: node.tagName, notes: node.description ?? '', publishedAt: node.publishedAt, url: node.url,
          });
        }
        // Newest first: once a page reaches releases before `since`, later pages are older still.
        after = page.pageInfo.hasNextPage && !older ? page.pageInfo.endCursor : null;
      } while (after !== null);
      return ok(releases);
    },

    fetchProjectRepositories: async (owner, number) => {
      const answer = await graphql(projectRepositoriesQuery, { owner, number });
      if (!answer.ok) {
        return answer;
      }
      const parsed = projectRepositoriesPage.safeParse(answer.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const project = parsed.data.organization?.projectV2;
      if (project === null || project === undefined) {
        return err('not_found_or_no_access');
      }
      return ok(project.repositories.nodes.map((node) => ({ owner: node.owner.login, repo: node.name })));
    },

    fetchIssue: async (issue) => {
      const answer = await graphql(issueQuery, { owner: issue.owner, repo: issue.repo, number: issue.number });
      if (!answer.ok) {
        return answer.error === 'not_found_or_no_access' ? ok(null) : answer;
      }
      const parsed = issuePage.safeParse(answer.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const found = parsed.data.repository?.issue;
      return ok(found === null || found === undefined ? null : { id: found.id, databaseId: found.databaseId, title: found.title, body: found.body, type: found.issueType?.name ?? null });
    },

    transferIssue: async (issue, target) => {
      const details = await graphql(issueQuery, { owner: issue.owner, repo: issue.repo, number: issue.number });
      const repository = await graphql(repositoryIdQuery, { owner: target.owner, repo: target.repo });
      if (!details.ok) {
        return details;
      }
      if (!repository.ok) {
        return repository;
      }
      const source = issuePage.safeParse(details.value);
      const destination = repositoryIdPage.safeParse(repository.value);
      if (!source.success || !destination.success) {
        return err('invalid_response');
      }
      const issueId = source.data.repository?.issue?.id;
      const repositoryId = destination.data.repository?.id;
      if (issueId === undefined || repositoryId === undefined) {
        return err('not_found_or_no_access');
      }
      const moved = await graphql(transferMutation, { issue: issueId, repository: repositoryId });
      if (!moved.ok) {
        return moved;
      }
      const parsed = transferPage.safeParse(moved.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const result = parsed.data.transferIssue.issue;
      return ok({
        owner: result.repository.owner.login,
        repo: result.repository.name,
        number: result.number,
        databaseId: result.databaseId,
        url: result.url,
        type: result.issueType?.name ?? null,
      });
    },

    findProjectItem: async (issue, project) => {
      const answer = await graphql(projectItemsQuery, { owner: issue.owner, repo: issue.repo, number: issue.number });
      if (!answer.ok) {
        return answer;
      }
      const parsed = projectItemsPage.safeParse(answer.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const item = parsed.data.repository?.issue?.projectItems.nodes.find(
        (node) => node?.project.number === project.number && node.project.owner.login?.toLowerCase() === project.owner.toLowerCase(),
      );
      return ok(item?.id ?? null);
    },

    setItemFields: async (owner, number, itemId, values) => {
      const answer = await graphql(projectFieldsQuery, { owner, number });
      if (!answer.ok) {
        return answer;
      }
      const parsed = projectFieldsPage.safeParse(answer.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const project = parsed.data.organization?.projectV2;
      if (project === null || project === undefined) {
        return err('not_found_or_no_access');
      }
      const same = (a: string | undefined, b: string): boolean => a?.trim().toLowerCase() === b.trim().toLowerCase();
      const set: string[] = [];
      for (const value of values) {
        const isDate = 'date' in value;
        const field = project.fields.nodes.find((node) => node?.dataType === (isDate ? 'DATE' : 'SINGLE_SELECT') && same(node.name, value.field));
        const optionId = isDate ? undefined : field?.options?.find((option) => same(option.name, value.option))?.id;
        if (field?.id === undefined || (!isDate && optionId === undefined)) {
          continue;
        }
        const updated = await graphql(setFieldMutation, {
          project: project.id,
          item: itemId,
          field: field.id,
          value: isDate ? { date: value.date } : { singleSelectOptionId: optionId },
        });
        if (!updated.ok) {
          return updated;
        }
        set.push(value.field);
      }
      return ok(set);
    },

    fetchRepository: async (owner, repo) => {
      const answer = await graphql(repositoryQuery, { owner, repo });
      if (!answer.ok) {
        return answer.error === 'not_found_or_no_access' ? ok(null) : answer;
      }
      const parsed = repositoryPage.safeParse(answer.value);
      if (!parsed.success) {
        return err('invalid_response');
      }
      const found = parsed.data.repository;
      return ok(found === null ? null : { owner: found.owner.login, repo: found.name });
    },
  };
}
