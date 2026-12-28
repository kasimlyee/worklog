import 'server-only';
import * as z from 'zod';
import { ok } from '#src/lib/result.ts';
import { parseIsoDate } from '#src/server/domain/calendar.ts';
import { repoKey } from '#src/server/domain/github-work.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import type { IssueRef, ItemFieldValue, WorkClient } from '#src/server/github/work.ts';
import { selectLatestSyncRun } from '#src/server/repositories/github-sync.ts';
import { selectProject } from '#src/server/repositories/projects.ts';
import { conflict, invalid, notFound, parseInput, type ServiceResult } from './errors.ts';
import { isUuid } from './fields.ts';
import { syncProjects, type SyncDeps } from './github-sync.ts';
import {
  assigneeLogin,
  fullName,
  issueRefOf,
  noteLinkedParts,
  openLinkedPart,
  priorityField,
  priorityInput,
  targetDateField,
  type LinkedPart,
} from './github-issues.ts';
import { gitHubMessage } from './pull-requests.ts';

/*
 * BR-54: the owner schedules an open GitHub issue the sync is waiting on (no assignee or no
 * date) from Worklog: the assignee goes on the issue, Target date and Priority on its GitHub
 * Project item, then the project syncs so the issue is copied straight away.
 * BR-64: the owner may also move the issue to another of the project's repositories, or open a
 * linked part of it in one, with its own assignee.
 */

export type WaitingIssueDeps = SyncDeps & { readonly github: GitHubClient; readonly work: WorkClient };

const scheduleInput = z.object({
  url: z.string().trim().min(1),
  assignee: z.string().trim().default(''),
  targetDate: z.string().trim().default(''),
  priority: priorityInput,
  repository: z.string().trim().default(''),
  alsoRepository: z.string().trim().default(''),
  alsoAssignee: z.string().trim().default(''),
});

/** `assigned`, `dated` and `prioritised` are null when not asked for. `copied`: the sync took it. */
export type ScheduledIssue = {
  readonly assigned: boolean | null;
  readonly dated: boolean | null;
  readonly prioritised: boolean | null;
  readonly copied: boolean;
  /** The issue's new address after a move, null when it stayed. */
  readonly moved: string | null;
  /** The linked part opened in another repository, null when none was asked for. */
  readonly part: LinkedPart | null;
};

const tokenMessage = (error: string, needs: string): string | null =>
  error === 'forbidden' || error === 'not_found_or_no_access' ? `Worklog’s GitHub token may not do this in that repository (it needs ${needs}).` : null;

/** BR-64: the repositories a waiting issue can move to or open a part in; none when GitHub cannot say. */
export async function waitingRepositories(deps: WaitingIssueDeps, projectId: string): Promise<readonly string[]> {
  const project = isUuid(projectId) ? await selectProject(deps.db, projectId) : undefined;
  if (project === undefined || project.githubOwner === null || project.githubProjectNumber === null) {
    return [];
  }
  const repositories = await deps.work.fetchProjectRepositories(project.githubOwner, project.githubProjectNumber);
  return repositories.ok ? repositories.value.map(fullName).sort() : [];
}

export async function scheduleWaitingIssue(deps: WaitingIssueDeps, projectId: string, input: unknown): Promise<ServiceResult<ScheduledIssue>> {
  const project = isUuid(projectId) ? await selectProject(deps.db, projectId) : undefined;
  if (project === undefined) {
    return notFound;
  }
  if (project.githubOwner === null || project.githubProjectNumber === null) {
    return conflict('Link this project to a GitHub Project in its settings first.');
  }
  const parsed = parseInput(scheduleInput, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { url, assignee, targetDate, priority, repository, alsoRepository } = parsed.value;
  // Only an issue the last sync listed as waiting: never an arbitrary GitHub address.
  const waiting = (await selectLatestSyncRun(deps.db, projectId))?.waiting ?? [];
  const original = issueRefOf(url);
  if (!waiting.some((item) => item.url === url) || original === null) {
    return conflict('This issue is no longer waiting. Reload the page.');
  }
  const gitHubProject = { owner: project.githubOwner, number: project.githubProjectNumber };

  const login = await assigneeLogin(deps.db, assignee);
  if (login === undefined) {
    return invalid({ assignee: 'Choose someone from the list.' });
  }
  const alsoLogin = await assigneeLogin(deps.db, parsed.value.alsoAssignee);
  if (alsoLogin === undefined) {
    return invalid({ alsoAssignee: 'Choose someone from the list.' });
  }
  const date = targetDate === '' ? null : parseIsoDate(targetDate);
  if (date === null && targetDate !== '') {
    return invalid({ targetDate: 'Enter a date.' });
  }

  const here = repoKey(original);
  const moveTo = repository === '' || repository.toLowerCase() === here ? '' : repository.toLowerCase();
  const alsoTo = alsoRepository.toLowerCase();
  let moveTarget = null;
  let alsoTarget = null;
  if (moveTo !== '' || alsoTo !== '') {
    const repositories = await deps.work.fetchProjectRepositories(gitHubProject.owner, gitHubProject.number);
    if (!repositories.ok) {
      return conflict(gitHubMessage(repositories.error));
    }
    moveTarget = moveTo === '' ? null : (repositories.value.find((name) => repoKey(name) === moveTo) ?? null);
    if (moveTo !== '' && moveTarget === null) {
      return invalid({ repository: 'Choose one of the project’s repositories.' });
    }
    alsoTarget = alsoTo === '' ? null : (repositories.value.find((name) => repoKey(name) === alsoTo) ?? null);
    if (alsoTo !== '' && alsoTarget === null) {
      return invalid({ alsoRepository: 'Choose one of the project’s repositories.' });
    }
    if (alsoTarget !== null && repoKey(alsoTarget) === repoKey(moveTarget ?? original)) {
      return invalid({ alsoRepository: 'Choose a repository other than the issue’s own.' });
    }
  }
  if (alsoTarget === null && alsoLogin !== null) {
    return invalid({ alsoRepository: 'Choose the repository for this assignee.' });
  }
  if (login === null && date === null && priority === '' && moveTarget === null && alsoTarget === null) {
    return invalid({ assignee: 'Choose an assignee, a Target date, a priority or a repository.' });
  }

  // Read the issue before a move: its type may not move with it, and a part copies its text.
  const details = moveTarget === null && alsoTarget === null ? null : await deps.work.fetchIssue(original);
  if (details !== null && !details.ok) {
    return conflict(gitHubMessage(details.error));
  }
  if (details !== null && details.value === null) {
    return conflict('This issue is no longer on GitHub. Reload the page.');
  }
  const source = details?.value ?? null;

  let issue: IssueRef = original;
  let issueUrl = url;
  let moved: string | null = null;
  let movedDatabaseId: number | null = null;
  if (moveTarget !== null) {
    const result = await deps.work.transferIssue(original, moveTarget);
    if (!result.ok) {
      return conflict(tokenMessage(result.error, 'Issues: read and write in both repositories') ?? gitHubMessage(result.error));
    }
    issue = { owner: result.value.owner, repo: result.value.repo, number: result.value.number };
    issueUrl = result.value.url;
    moved = result.value.url;
    movedDatabaseId = result.value.databaseId;
    if (source !== null && source.type !== null && result.value.type === null) {
      // GitHub does not say the type moves with the issue; a failure leaves it without one.
      await deps.github.setIssueType(issue, issue.number, source.type);
    }
  }

  let assigned: boolean | null = null;
  if (login !== null) {
    const result = await deps.github.addAssignees(issue, issue.number, [login]);
    if (!result.ok) {
      return conflict(tokenMessage(result.error, 'Issues: read and write') ?? gitHubMessage(result.error));
    }
    assigned = result.value.some((name) => name.toLowerCase() === login.toLowerCase());
  }

  const fields: ItemFieldValue[] = [
    ...(date === null ? [] : [{ field: targetDateField, date }]),
    ...(priority === '' ? [] : [{ field: priorityField, option: priority }]),
  ];
  let set: readonly string[] = [];
  if (fields.length > 0 || movedDatabaseId !== null) {
    const item = await deps.work.findProjectItem(issue, gitHubProject);
    if (!item.ok) {
      return conflict(gitHubMessage(item.error));
    }
    let itemId = item.value;
    if (itemId === null && movedDatabaseId !== null) {
      // A moved issue may leave the GitHub Project; put it back so the sync still sees it.
      const added = await deps.github.addIssueToProject(gitHubProject.owner, gitHubProject.number, movedDatabaseId);
      itemId = added.ok ? added.value : null;
    }
    if (itemId !== null && fields.length > 0) {
      const result = await deps.work.setItemFields(gitHubProject.owner, gitHubProject.number, itemId, fields);
      if (!result.ok) {
        return conflict(tokenMessage(result.error, 'Projects: read and write') ?? gitHubMessage(result.error));
      }
      set = result.value;
    }
  }

  let part: LinkedPart | null = null;
  if (alsoTarget !== null && source !== null) {
    part = await openLinkedPart(deps, gitHubProject, { target: alsoTarget, assignee: alsoLogin }, { url: issueUrl, title: source.title, body: source.body, type: source.type }, fields);
    await noteLinkedParts(deps.github, issue, [part]);
  }

  const [synced] = await syncProjects(deps, { projectId });
  const copied = synced?.ok === true && !synced.value.waiting.some((item) => item.url === url || item.url === issueUrl);
  return ok({
    assigned,
    dated: date === null ? null : set.includes(targetDateField),
    prioritised: priority === '' ? null : set.includes(priorityField),
    copied,
    moved,
    part,
  });
}
