'use server';

import { appIssueReportDeps } from '#src/server/app-context.ts';
import { requireSession } from '#src/server/auth/next-session.ts';
import { errorMessage } from '#src/server/services/errors.ts';
import { prepareUpload, reportIssue } from '#src/server/services/issue-reports.ts';
import type { FormState, UploadTicket } from '#src/ui/view-models/forms.ts';
import { formObject, revalidateProject, toFormState } from './support.ts';

/** BR-63: where the browser may upload one file (it sends the file straight to R2). */
export async function prepareUploadAction(_projectId: string, input: { readonly kind: string; readonly contentType: string; readonly size: number }): Promise<UploadTicket> {
  await requireSession();
  const result = prepareUpload(appIssueReportDeps(), input);
  if (result.ok) {
    return { ok: true, key: result.value.key, uploadUrl: result.value.uploadUrl };
  }
  const { error } = result;
  return { ok: false, message: error.code === 'invalid' ? (Object.values(error.fieldErrors)[0] ?? errorMessage(error)) : errorMessage(error) };
}

/** BR-63 */
export async function reportIssueAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const session = await requireSession();
  const result = await reportIssue(appIssueReportDeps(), projectId, session.githubUserId, formObject(formData));
  if (!result.ok) {
    return toFormState(result, formData, null);
  }
  revalidateProject(projectId);
  const { url, onProject, assigned, dated, prioritised, typed } = result.value;
  const notes = [
    onProject ? 'added to the project' : 'not added to the GitHub Project (the token needs Projects: read and write)',
    assigned === false ? 'not assigned (GitHub dropped the assignee: they need access to the repository)' : null,
    dated === false ? 'Target date not set (add it on GitHub)' : null,
    prioritised === false ? 'Priority not set (add it on GitHub)' : null,
    typed === false ? 'Type not set (add it on GitHub)' : null,
    assigned === true && dated === true ? 'Worklog copies it at the next sync' : null,
  ].filter((note) => note !== null);
  return { status: 'success', message: `Opened on GitHub: ${url}. ${notes.join('; ')}.` };
}
