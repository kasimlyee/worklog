import 'server-only';
import * as z from 'zod';
import { ok } from '#src/lib/result.ts';
import { parseIsoDate } from '#src/server/domain/calendar.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import type { ItemFieldValue, WorkClient } from '#src/server/github/work.ts';
import { selectLatestSyncRun } from '#src/server/repositories/github-sync.ts';
import { selectProject } from '#src/server/repositories/projects.ts';
import { conflict, invalid, notFound, parseInput, type ServiceResult } from './errors.ts';
import { isUuid } from './fields.ts';
import { syncProjects, type SyncDeps } from './github-sync.ts';
import { assignees, priorityField, priorityInput, targetDateField } from './issue-reports.ts';
import { gitHubMessage } from './pull-requests.ts';

/*
 * BR-54: the owner schedules an open GitHub issue the sync is waiting on (no assignee or no
 * date) from Worklog: the assignee goes on the issue, Target date and Priority on its GitHub
 * Project item, then the project syncs so the issue is copied straight away.
 */

export type WaitingIssueDeps = SyncDeps & { readonly github: GitHubClient; readonly work: WorkClient };

const scheduleInput = z.object({
  url: z.string().trim().min(1),
  assignee: z.string().trim().default(''),
  targetDate: z.string().trim().default(''),
  priority: priorityInput,
});

/** `assigned`, `dated` and `prioritised` are null when not asked for. `copied`: the sync took it. */
export type ScheduledIssue = {
  readonly assigned: boolean | null;
  readonly dated: boolean | null;
  readonly prioritised: boolean | null;
  readonly copied: boolean;
};

const issueUrl = /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/issues\/(\d+)$/;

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
  const { url, assignee, targetDate, priority } = parsed.value;
  // Only an issue the last sync listed as waiting: never an arbitrary GitHub address.
  const waiting = (await selectLatestSyncRun(deps.db, projectId))?.waiting ?? [];
  const parts = issueUrl.exec(url);
  if (!waiting.some((item) => item.url === url) || parts === null) {
    return conflict('This issue is no longer waiting. Reload the page.');
  }
  const [, owner = '', repo = '', number = ''] = parts;
  const issue = { owner, repo, number: Number(number) };

  const login = assignee === '' ? null : (await assignees(deps.db)).find((person) => person.login.toLowerCase() === assignee.toLowerCase())?.login;
  if (login === undefined) {
    return invalid({ assignee: 'Choose someone from the list.' });
  }
  const date = targetDate === '' ? null : parseIsoDate(targetDate);
  if (date === null && targetDate !== '') {
    return invalid({ targetDate: 'Enter a date.' });
  }
  if (login === null && date === null && priority === '') {
    return invalid({ assignee: 'Choose an assignee, a Target date or a priority.' });
  }

  let assigned: boolean | null = null;
  if (login !== null) {
    const result = await deps.github.addAssignees(issue, issue.number, [login]);
    if (!result.ok) {
      return conflict(
        result.error === 'forbidden' || result.error === 'not_found_or_no_access'
          ? 'Worklog’s GitHub token may not assign issues in this repository (it needs Issues: read and write).'
          : gitHubMessage(result.error),
      );
    }
    assigned = result.value.some((name) => name.toLowerCase() === login.toLowerCase());
  }

  const fields: ItemFieldValue[] = [
    ...(date === null ? [] : [{ field: targetDateField, date }]),
    ...(priority === '' ? [] : [{ field: priorityField, option: priority }]),
  ];
  let set: readonly string[] = [];
  if (fields.length > 0) {
    const item = await deps.work.findProjectItem(issue, { owner: project.githubOwner, number: project.githubProjectNumber });
    if (!item.ok) {
      return conflict(gitHubMessage(item.error));
    }
    if (item.value !== null) {
      const result = await deps.work.setItemFields(project.githubOwner, project.githubProjectNumber, item.value, fields);
      if (!result.ok) {
        return conflict(
          result.error === 'forbidden' ? 'Worklog’s GitHub token may not change the GitHub Project (it needs Projects: read and write).' : gitHubMessage(result.error),
        );
      }
      set = result.value;
    }
  }

  const [synced] = await syncProjects(deps, { projectId });
  const copied = synced?.ok === true && !synced.value.waiting.some((item) => item.url === url);
  return ok({
    assigned,
    dated: date === null ? null : set.includes(targetDateField),
    prioritised: priority === '' ? null : set.includes(priorityField),
    copied,
  });
}
