import type { Metadata } from 'next';
import { appDatabase, appToday, appWaitingIssueDeps } from '#src/server/app-context.ts';
import { planIssueTodayAction } from '#src/server/actions/plans.ts';
import { isWorkingDay } from '#src/server/domain/calendar.ts';
import { requireSession } from '#src/server/auth/next-session.ts';
import { arrangeIssues, toIssueVM, toWaitingVM } from '#src/server/mappers/view-models.ts';
import { getGithubSettings } from '#src/server/services/github-sync.ts';
import { assignees } from '#src/server/services/github-issues.ts';
import { scheduleWaitingIssueAction } from '#src/server/actions/waiting-issues.ts';
import { waitingRepositories } from '#src/server/services/waiting-issues.ts';
import { issuePriorities, listIssues } from '#src/server/services/issues.ts';
import type { IssuePriority } from '#src/server/db/types.ts';
import { IssuesScreen } from '#src/ui/components/issue-screens.tsx';
import { param, requireProject } from '#src/app/_lib/loaders.ts';

function isPriority(value: string): value is IssuePriority {
  return issuePriorities.some((priority) => priority === value);
}

export const metadata: Metadata = { title: 'Issues' };

export default async function IssuesPage({ params, searchParams }: PageProps<'/projects/[projectId]/issues'>): Promise<React.JSX.Element> {
  const session = await requireSession();
  const project = await requireProject((await params).projectId);
  const query = await searchParams;
  const requested = param(query, 'priority');
  const priority = isPriority(requested) ? requested : null;
  const sort = param(query, 'sort');
  const sortBy = sort === 'priority' || sort === 'deadline' ? sort : 'newest';
  const issues = arrangeIssues(await listIssues(appDatabase(), project.id, appToday()), { priority, sortBy }).map(toIssueVM);
  const github = await getGithubSettings(appDatabase(), project.id);
  const owner = session.role === 'owner';
  const people = owner ? await assignees(appDatabase()) : [];
  const waiting = github === null ? [] : toWaitingVM(github);
  const repositories = owner && waiting.length > 0 ? await waitingRepositories(appWaitingIssueDeps(), project.id) : [];
  return (
    <IssuesScreen
      projectId={project.id}
      open={issues.filter((issue) => issue.status !== 'resolved')}
      resolved={issues.filter((issue) => issue.status === 'resolved')}
      controls={{ priority: priority ?? '', sortBy }}
      waiting={waiting}
      {...(owner
        ? {
            schedule: {
              assignees: people.map((person) => ({ value: person.login, label: `${person.name} (${person.login})` })),
              repositories,
              save: scheduleWaitingIssueAction.bind(null, project.id),
            },
          }
        : {})}
      {...(isWorkingDay(appToday()) ? { planToday: planIssueTodayAction.bind(null, project.id) } : {})}
    />
  );
}
