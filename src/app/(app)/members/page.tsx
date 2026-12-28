import type { Metadata } from 'next';
import { appDatabase, appTimeZone } from '#src/server/app-context.ts';
import { requireOwner } from '#src/server/auth/next-session.ts';
import { inviteMemberAction, removeMemberAction } from '#src/server/actions/members.ts';
import { toMemberVM } from '#src/server/mappers/view-models.ts';
import { listMembers } from '#src/server/services/members.ts';
import { MembersScreen } from '#src/ui/components/settings-screens.tsx';

export const metadata: Metadata = { title: 'Members' };

/** BR-62 */
export default async function MembersPage(): Promise<React.JSX.Element> {
  await requireOwner();
  const timeZone = appTimeZone();
  const members = await listMembers(appDatabase());
  return <MembersScreen members={members.map((member) => toMemberVM(member, timeZone))} invite={inviteMemberAction} remove={removeMemberAction} />;
}
