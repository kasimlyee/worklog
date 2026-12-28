import 'server-only';
import type { Db } from '#src/server/db/client.ts';

export type MemberRow = {
  readonly id: string;
  readonly githubUserId: string;
  readonly githubLogin: string;
  readonly invitedAt: Date;
  readonly lastSignedInAt: Date | null;
};

export async function selectMembers(db: Db): Promise<readonly MemberRow[]> {
  return await db.selectFrom('members').selectAll().orderBy('githubLogin').execute();
}

export async function isMember(db: Db, githubUserId: string | number): Promise<boolean> {
  const row = await db.selectFrom('members').select('id').where('githubUserId', '=', String(githubUserId)).executeTakeFirst();
  return row !== undefined;
}

/** The new member's id, or undefined when this GitHub account is already a member. */
export async function insertMember(db: Db, values: { readonly githubUserId: number; readonly githubLogin: string }): Promise<string | undefined> {
  const row = await db
    .insertInto('members')
    .values(values)
    .onConflict((conflict) => conflict.column('githubUserId').doNothing())
    .returning('id')
    .executeTakeFirst();
  return row?.id;
}

/** Removes the member and ends their sessions; false when there was no such member. */
export async function deleteMember(db: Db, memberId: string): Promise<boolean> {
  const row = await db.deleteFrom('members').where('id', '=', memberId).returning('githubUserId').executeTakeFirst();
  if (row === undefined) {
    return false;
  }
  await db.deleteFrom('sessions').where('githubUserId', '=', row.githubUserId).execute();
  return true;
}

export async function touchMemberSignIn(db: Db, githubUserId: number, at: Date): Promise<void> {
  await db.updateTable('members').set({ lastSignedInAt: at }).where('githubUserId', '=', String(githubUserId)).execute();
}

/** BR-63: how a signed-in member is named: the person with their login, else the login. */
export async function selectMemberName(db: Db, githubUserId: string): Promise<string | undefined> {
  const row = await db
    .selectFrom('members as m')
    .leftJoin('people as p', (join) => join.on((eb) => eb(eb.fn('lower', ['p.githubLogin']), '=', eb.fn('lower', ['m.githubLogin']))))
    .select(['m.githubLogin', 'p.name'])
    .where('m.githubUserId', '=', githubUserId)
    .executeTakeFirst();
  return row === undefined ? undefined : (row.name ?? row.githubLogin);
}
