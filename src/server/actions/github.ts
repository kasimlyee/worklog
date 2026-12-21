'use server';

import { appAllowedOrgs, appDatabase, appSyncDeps } from '#src/server/app-context.ts';
import { requireSession } from '#src/server/auth/next-session.ts';
import { linkGithubProject, syncProjects } from '#src/server/services/github-sync.ts';
import type { FormState } from '#src/ui/view-models/forms.ts';
import { formObject, revalidateProject, toFormState } from './support.ts';

/** BR-51 */
export async function linkGithubProjectAction(projectId: string, _previous: FormState, formData: FormData): Promise<FormState> {
  await requireSession();
  const result = await linkGithubProject(appDatabase(), appAllowedOrgs(), projectId, formObject(formData));
  if (result.ok) {
    revalidateProject(projectId);
  }
  return toFormState(result, formData, 'GitHub settings saved.');
}

/** BR-56: sync this project now instead of waiting for the next scheduled run. */
export async function syncGithubNowAction(projectId: string): Promise<FormState> {
  await requireSession();
  const [result] = await syncProjects(appSyncDeps(), { projectId });
  revalidateProject(projectId);
  if (result === undefined) {
    return { status: 'error', message: 'Link this project to a GitHub Project first.', fieldErrors: {}, values: {} };
  }
  if (!result.ok) {
    return { status: 'error', message: result.error.message, fieldErrors: {}, values: {} };
  }
  const { counts } = result.value;
  return {
    status: 'success',
    message: `Synced: ${String(counts.issuesAdded)} issues added, ${String(counts.entriesAdded)} log entries added, ${String(counts.waiting)} waiting.`,
  };
}
