import type { Metadata } from 'next';
import { appDatabase, appMemberDeps, appTimeZone } from '#src/server/app-context.ts';
import { requireOwner } from '#src/server/auth/next-session.ts';
import { inviteMemberAction, removeMemberAction } from '#src/server/actions/members.ts';
import { toAccountVM, toMemberVM } from '#src/server/mappers/view-models.ts';
import { errorMessage } from '#src/server/services/errors.ts';
import { findAccount, listMembers, listOrgCandidates } from '#src/server/services/members.ts';
import { MembersScreen } from '#src/ui/components/settings-screens.tsx';
import type { InviteChoicesVM } from '#src/ui/view-models/settings.ts';
import { param } from '#src/app/_lib/loaders.ts';

export const metadata: Metadata = { title: 'Members' };

/** BR-62: `?find=<login>` looks an account up so the owner sees who it is before inviting. */
export default async function MembersPage({ searchParams }: PageProps<'/members'>): Promise<React.JSX.Element> {
  await requireOwner();
  const timeZone = appTimeZone();
  const deps = appMemberDeps();
  const query = param(await searchParams, 'find').trim();
  const [members, organisation, found] = await Promise.all([
    listMembers(appDatabase()),
    listOrgCandidates(deps),
    query === '' ? Promise.resolve(null) : findAccount(deps, { githubLogin: query }),
  ]);
  const choices: InviteChoicesVM = {
    organisation: { accounts: organisation.candidates.map(toAccountVM), problem: organisation.problem },
    lookup: {
      query,
      account: found?.ok === true ? toAccountVM(found.value) : null,
      problem: found === null || found.ok ? null : found.error.code === 'invalid' ? (Object.values(found.error.fieldErrors)[0] ?? errorMessage(found.error)) : errorMessage(found.error),
    },
  };
  return (
    <MembersScreen members={members.map((member) => toMemberVM(member, timeZone))} choices={choices} invite={inviteMemberAction} remove={removeMemberAction} />
  );
}
