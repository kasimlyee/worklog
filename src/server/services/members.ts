import 'server-only';
import * as z from 'zod';
import { ok } from '#src/lib/result.ts';
import type { Db } from '#src/server/db/client.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import { deleteMember, insertMember, selectMembers } from '#src/server/repositories/members.ts';
import { conflict, invalid, notFound, parseInput, type ServiceResult } from './errors.ts';
import { isUuid } from './fields.ts';
import { gitHubMessage } from './pull-requests.ts';

/*
 * BR-62: the owner invites people by their GitHub login and can remove them. An invite stores
 * the account's numeric id, read from GitHub, so it keeps working if they change their login.
 */

export type Member = {
  readonly id: string;
  readonly githubLogin: string;
  readonly invitedAt: Date;
  readonly lastSignedInAt: Date | null;
};

export type MemberDeps = { readonly db: Db; readonly github: GitHubClient; readonly ownerUserId: number };

const inviteInput = z.object({
  githubLogin: z
    .string()
    .trim()
    .min(1, 'Enter their GitHub login.')
    .max(39, 'A GitHub login is at most 39 characters.')
    .regex(/^[A-Za-z0-9-]+$/, 'A GitHub login has only letters, digits and dashes.'),
});

export async function listMembers(db: Db): Promise<readonly Member[]> {
  return (await selectMembers(db)).map(({ id, githubLogin, invitedAt, lastSignedInAt }) => ({ id, githubLogin, invitedAt, lastSignedInAt }));
}

export async function inviteMember(deps: MemberDeps, input: unknown): Promise<ServiceResult<{ readonly id: string }>> {
  const parsed = parseInput(inviteInput, input);
  if (!parsed.ok) {
    return parsed;
  }
  const user = await deps.github.fetchUser(parsed.value.githubLogin);
  if (!user.ok) {
    return user.error === 'not_found_or_no_access'
      ? invalid({ githubLogin: 'No GitHub account has this login.' })
      : conflict(gitHubMessage(user.error));
  }
  if (user.value.id === deps.ownerUserId) {
    return invalid({ githubLogin: 'This is the owner’s account.' });
  }
  const id = await insertMember(deps.db, { githubUserId: user.value.id, githubLogin: user.value.login });
  return id === undefined ? invalid({ githubLogin: 'This account is already a member.' }) : ok({ id });
}

/** Removing a member also signs them out everywhere. */
export async function removeMember(db: Db, memberId: string): Promise<ServiceResult<{ readonly id: string }>> {
  if (!isUuid(memberId)) {
    return notFound;
  }
  return (await deleteMember(db, memberId)) ? ok({ id: memberId }) : notFound;
}
