import type { Metadata } from 'next';
import { appIssueReportDeps } from '#src/server/app-context.ts';
import { requireSession } from '#src/server/auth/next-session.ts';
import { prepareUploadAction, previewDescriptionAction, reportIssueAction } from '#src/server/actions/issue-reports.ts';
import { getReportForm, mediaLimits } from '#src/server/services/issue-reports.ts';
import { EmptyState } from '#src/ui/components/empty-state.tsx';
import { IssueReportForm } from '#src/ui/components/issue-report-form.tsx';
import { PageHeader } from '#src/ui/components/page-header.tsx';
import { requireProject } from '#src/app/_lib/loaders.ts';

export const metadata: Metadata = { title: 'Report an issue' };

/** BR-63 */
export default async function ReportIssuePage({ params }: PageProps<'/projects/[projectId]/issues/report'>): Promise<React.JSX.Element> {
  const session = await requireSession();
  const project = await requireProject((await params).projectId);
  const form = await getReportForm(appIssueReportDeps(), project.id);
  return (
    <div>
      <PageHeader title="Report an issue" description="Opens an issue on GitHub and adds it to the project’s GitHub Project. Files open only for signed-in Worklog users." />
      {form.available ? (
        <IssueReportForm
          repositories={form.repositories.map((name) => ({ value: name, label: name }))}
          limits={mediaLimits}
          owner={session.role === 'owner' ? { assignees: form.assignees.map((person) => ({ value: person.login, label: `${person.name} (${person.login})` })) } : null}
          prepare={prepareUploadAction.bind(null, project.id)}
          preview={previewDescriptionAction}
          report={reportIssueAction.bind(null, project.id)}
        />
      ) : (
        <EmptyState>{form.reason}</EmptyState>
      )}
    </div>
  );
}
