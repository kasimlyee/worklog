'use server';

import { appWaitingIssueDeps } from '#src/server/app-context.ts';
import { requireOwner } from '#src/server/auth/next-session.ts';
import { scheduleWaitingIssue } from '#src/server/services/waiting-issues.ts';
import type { FormState } from '#src/ui/view-models/forms.ts';
import { formObject, revalidateProject, toFormState } from './support.ts';

/** BR-54: the owner sets a waiting issue's assignee, Target date and Priority on GitHub. */
export async function scheduleWaitingIssueAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  await requireOwner();
  const result = await scheduleWaitingIssue(appWaitingIssueDeps(), projectId, formObject(formData));
  if (!result.ok) {
    return toFormState(result, formData, null);
  }
  revalidateProject(projectId);
  const { assigned, dated, prioritised, copied } = result.value;
  const notes = [
    assigned === false ? 'GitHub dropped the assignee (they need access to the repository)' : null,
    dated === false ? 'the Target date was not set (is the issue on the GitHub Project?)' : null,
    prioritised === false ? 'the Priority was not set' : null,
  ].filter((note) => note !== null);
  const outcome = copied ? 'Saved on GitHub and copied into Worklog' : 'Saved on GitHub; it still waits for what it lacks';
  return { status: 'success', message: notes.length === 0 ? `${outcome}.` : `${outcome}, but ${notes.join('; ')}.` };
}
