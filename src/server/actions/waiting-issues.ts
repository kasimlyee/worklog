'use server';

import { appWaitingIssueDeps } from '#src/server/app-context.ts';
import { requireOwner } from '#src/server/auth/next-session.ts';
import { scheduleWaitingIssue } from '#src/server/services/waiting-issues.ts';
import type { FormState } from '#src/ui/view-models/forms.ts';
import { formObject, revalidateProject, toFormState } from './support.ts';

/** BR-54, BR-64: the owner schedules a waiting issue on GitHub, moves it, or opens a part elsewhere. */
export async function scheduleWaitingIssueAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  await requireOwner();
  const result = await scheduleWaitingIssue(appWaitingIssueDeps(), projectId, formObject(formData));
  if (!result.ok) {
    return toFormState(result, formData, null);
  }
  revalidateProject(projectId);
  const { assigned, dated, prioritised, copied, moved, part } = result.value;
  const notes = [
    assigned === false ? 'GitHub dropped the assignee (they need access to the repository)' : null,
    dated === false ? 'the Target date was not set (is the issue on the GitHub Project?)' : null,
    prioritised === false ? 'the Priority was not set' : null,
    part !== null && part.url === null ? `the part in ${part.repository} was not opened (the token needs Issues: read and write there)` : null,
    part !== null && part.assigned === false ? 'GitHub dropped the part’s assignee' : null,
  ].filter((note) => note !== null);
  const partUrl = part?.url ?? null;
  const done = [moved === null ? null : `moved to ${moved}`, partUrl === null ? null : `also opened ${partUrl}`].filter((note) => note !== null);
  const saved = done.length === 0 ? 'Saved on GitHub' : `Saved on GitHub (${done.join('; ')})`;
  const outcome = copied ? `${saved} and copied into Worklog` : `${saved}; it still waits for what it lacks`;
  return { status: 'success', message: notes.length === 0 ? `${outcome}.` : `${outcome}, but ${notes.join('; ')}.` };
}
