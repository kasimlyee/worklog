import 'server-only';
import * as z from 'zod';
import type { Db } from '#src/server/db/client.ts';
import type { RepoName } from '#src/server/domain/github-work.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import type { ItemFieldValue, WorkClient } from '#src/server/github/work.ts';
import { selectPeople } from '#src/server/repositories/projects.ts';

/*
 * The GitHub steps shared by reporting an issue (BR-63) and scheduling a waiting one (BR-54):
 * who can be assigned, the project fields Worklog sets, and opening a linked part of the same
 * work in another repository (BR-64).
 */

/** Someone the issue can be assigned to: a person with a GitHub login. */
export type Assignee = { readonly login: string; readonly name: string };

/** People who can be assigned on GitHub: those with a GitHub login. */
export async function assignees(db: Db): Promise<readonly Assignee[]> {
  return (await selectPeople(db, false)).flatMap((person) => (person.githubLogin === null ? [] : [{ login: person.githubLogin, name: person.name }]));
}

/** The login as GitHub spells it, null for none, undefined when it is no one's (refuse it). */
export async function assigneeLogin(db: Db, login: string): Promise<string | null | undefined> {
  if (login === '') {
    return null;
  }
  return (await assignees(db)).find((person) => person.login.toLowerCase() === login.toLowerCase())?.login;
}

/** The project fields the sync reads as the deadline (BR-54) and the priority (BR-37). */
export const targetDateField = 'Target date';
export const priorityField = 'Priority';

/** An optional priority, as the forms send it. */
export const priorityInput = z.enum(['', 'urgent', 'high', 'medium', 'low'], 'Choose a priority from the list.').default('');

/** BR-58: the organisation issue types Worklog reads as kinds. */
export const kindInput = z.enum(['', 'bug', 'feature', 'task'], 'Choose a type from the list.').default('');
export const issueTypes = { bug: 'Bug', feature: 'Feature', task: 'Task' } as const;

export const fullName = (name: RepoName): string => `${name.owner}/${name.repo}`;

export type GitHubProject = { readonly owner: string; readonly number: number };

type Clients = { readonly github: GitHubClient; readonly work: WorkClient };

/** The project fields set on the item; none when it is not on the project or GitHub refused. */
export async function setProjectFields(
  work: WorkClient,
  project: GitHubProject,
  itemId: string | null,
  values: readonly ItemFieldValue[],
): Promise<readonly string[]> {
  if (itemId === null || values.length === 0) {
    return [];
  }
  const result = await work.setItemFields(project.owner, project.number, itemId, values);
  return result.ok ? result.value : [];
}

/** One part of the work opened in another repository. `url` is null when GitHub refused it. */
export type LinkedPart = { readonly repository: string; readonly url: string | null; readonly assigned: boolean | null; readonly onProject: boolean };

/**
 * BR-64: opens the same work in another repository (title, text, type, assignee there), puts
 * it on the GitHub Project with the same fields, and says which issue it belongs with.
 */
export async function openLinkedPart(
  clients: Clients,
  project: GitHubProject,
  part: { readonly target: RepoName; readonly assignee: string | null },
  source: { readonly url: string; readonly title: string; readonly body: string; readonly type: string | null },
  fields: readonly ItemFieldValue[],
): Promise<LinkedPart> {
  const body = `${source.body.trim() === '' ? '' : `${source.body.trim()}\n\n`}_Part of the same work as ${source.url}._`;
  const created = await clients.github.createIssue(part.target, {
    title: source.title,
    body,
    ...(part.assignee === null ? {} : { assignees: [part.assignee] }),
    ...(source.type === null ? {} : { type: source.type }),
  });
  if (!created.ok) {
    return { repository: fullName(part.target), url: null, assigned: null, onProject: false };
  }
  const added = await clients.github.addIssueToProject(project.owner, project.number, created.value.id);
  await setProjectFields(clients.work, project, added.ok ? added.value : null, fields);
  const login = part.assignee;
  return {
    repository: fullName(part.target),
    url: created.value.url,
    assigned: login === null ? null : created.value.assignees.some((name) => name.toLowerCase() === login.toLowerCase()),
    onProject: added.ok,
  };
}

/** BR-64: tells the first issue where the other parts are (a comment, so its text stays its own). */
export async function noteLinkedParts(github: GitHubClient, issue: { readonly owner: string; readonly repo: string; readonly number: number }, parts: readonly LinkedPart[]): Promise<void> {
  const urls = parts.flatMap((part) => (part.url === null ? [] : [part.url]));
  if (urls.length > 0) {
    // A failed comment leaves the parts linked one way (each part names this issue).
    await github.addComment({ owner: issue.owner, repo: issue.repo }, issue.number, `Also opened in: ${urls.join(', ')}`);
  }
}

/** The repository part of a GitHub issue address. */
export function issueRefOf(url: string): { readonly owner: string; readonly repo: string; readonly number: number } | null {
  const parts = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/issues\/(\d+)$/.exec(url);
  if (parts === null) {
    return null;
  }
  const [, owner = '', repo = '', number = ''] = parts;
  return { owner, repo, number: Number(number) };
}
