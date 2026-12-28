'use server';

import { revalidatePath } from 'next/cache';
import { appDatabase, appMemberDeps } from '#src/server/app-context.ts';
import { requireOwner } from '#src/server/auth/next-session.ts';
import { inviteMember, removeMember } from '#src/server/services/members.ts';
import type { FormState } from '#src/ui/view-models/forms.ts';
import { field, formObject, toFormState } from './support.ts';

/** BR-62 */
export async function inviteMemberAction(_previous: FormState, formData: FormData): Promise<FormState> {
  await requireOwner();
  const result = await inviteMember(appMemberDeps(), formObject(formData));
  if (result.ok) {
    revalidatePath('/members');
  }
  return toFormState(result, formData, 'Invited. They can sign in with GitHub now.');
}

/** BR-62: also signs them out everywhere. */
export async function removeMemberAction(formData: FormData): Promise<void> {
  await requireOwner();
  await removeMember(appDatabase(), field(formData, 'memberId'));
  revalidatePath('/members');
}
