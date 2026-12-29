'use server';

import { appIssueReportDeps } from '#src/server/app-context.ts';
import { requireSession } from '#src/server/auth/next-session.ts';
import { errorMessage } from '#src/server/services/errors.ts';
import { renderMarkdown } from '#src/server/services/markdown.ts';
import { prepareUpload, reportIssue } from '#src/server/services/issue-reports.ts';
import type { LinkedPart } from '#src/server/services/github-issues.ts';
import type { FormState, UploadTicket } from '#src/ui/view-models/forms.ts';
import { formObject, revalidateProject, toFormState } from './support.ts';

/** BR-63: where the browser may upload one file (it sends the file straight to R2). */
export async function prepareUploadAction(_projectId: string, input: { readonly kind: string; readonly contentType: string; readonly size: number }): Promise<UploadTicket> {
  await requireSession();
  const result = prepareUpload(appIssueReportDeps(), input);
  if (result.ok) {
    return { ok: true, key: result.value.key, uploadUrl: result.value.uploadUrl, viewUrl: result.value.viewUrl };
  }
  const { error } = result;
  return { ok: false, message: error.code === 'invalid' ? (Object.values(error.fieldErrors)[0] ?? errorMessage(error)) : errorMessage(error) };
}

/** BR-63: the description as Worklog renders Markdown (the same safe renderer as notes). */
export async function previewDescriptionAction(source: string): Promise<string> {
  await requireSession();
  return renderMarkdown(typeof source === 'string' ? source.slice(0, 10000) : '');
}

/** BR-63, BR-64 */
export async function reportIssueAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  const session = await requireSession();
  const result = await reportIssue(appIssueReportDeps(), projectId, session.githubUserId, formObject(formData, ['alsoIn', 'imageKeys', 'videoKeys']));
  if (!result.ok) {
    return toFormState(result, formData, null);
  }
  revalidateProject(projectId);
  const { url, onProject, assigned, dated, prioritised, typed, parts } = result.value;
  const notes = [
    onProject ? 'added to the project' : 'not added to the GitHub Project (the token needs Projects: read and write)',
    assigned === false ? 'not assigned (GitHub dropped the assignee: they need access to the repository)' : null,
    dated === false ? 'Target date not set (add it on GitHub)' : null,
    prioritised === false ? 'Priority not set (add it on GitHub)' : null,
    typed === false ? 'Type not set (add it on GitHub)' : null,
    assigned === true && dated === true ? 'Worklog copies it at the next sync' : null,
    ...parts.map((part) => partNote(part)),
  ].filter((note) => note !== null);
  return { status: 'success', message: `Opened on GitHub: ${url}. ${notes.join('; ')}.` };
}

function partNote(part: LinkedPart): string {
  if (part.url === null) {
    return `not opened in ${part.repository} (the token needs Issues: read and write there)`;
  }
  const lacks = [part.assigned === false ? 'GitHub dropped its assignee' : null, part.onProject ? null : 'not on the GitHub Project'].filter((note) => note !== null);
  return lacks.length === 0 ? `also opened ${part.url}` : `also opened ${part.url} (${lacks.join(', ')})`;
}
