import 'server-only';
import * as z from 'zod';
import { ok } from '#src/lib/result.ts';
import type { Db } from '#src/server/db/client.ts';
import type { GitHubAccount, GitHubClient, GitHubErrorCode } from '#src/server/github/client.ts';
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

export type MemberDeps = {
  readonly db: Db;
  readonly github: GitHubClient;
  readonly ownerUserId: number;
  /** The organisations whose members are offered for an invite (GITHUB_ALLOWED_ORGS). */
  readonly orgs: readonly string[];
};

/** A GitHub account shown before inviting, and where it stands. */
export type InviteCandidate = GitHubAccount & { readonly standing: 'owner' | 'member' | 'invitable' };

export type OrgCandidates = { readonly candidates: readonly InviteCandidate[]; readonly problem: string | null };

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

function standingOf(deps: MemberDeps, account: GitHubAccount, memberIds: ReadonlySet<string>): InviteCandidate {
  const standing = account.id === deps.ownerUserId ? 'owner' : memberIds.has(String(account.id)) ? 'member' : 'invitable';
  return { ...account, standing };
}

async function memberIds(db: Db): Promise<ReadonlySet<string>> {
  return new Set((await selectMembers(db)).map((member) => member.githubUserId));
}

function orgProblem(code: GitHubErrorCode): string {
  return code === 'forbidden' || code === 'not_found_or_no_access'
    ? 'Worklog’s GitHub token cannot list the organisation’s members (it needs organisation Members: read).'
    : gitHubMessage(code);
}

/** BR-62: the people in the allowed organisations, with their names, and who is invited already. */
export async function listOrgCandidates(deps: MemberDeps): Promise<OrgCandidates> {
  const byId = new Map<number, GitHubAccount>();
  for (const org of deps.orgs) {
    const members = await deps.github.listOrgMembers(org);
    if (!members.ok) {
      return { candidates: [], problem: orgProblem(members.error) };
    }
    for (const member of members.value) {
      byId.set(member.id, member);
    }
  }
  // The member list has no names: read each account (a failed read keeps the login only).
  const accounts = await Promise.all(
    [...byId.values()].map(async (member) => {
      const full = await deps.github.fetchUser(member.login);
      return full.ok ? full.value : member;
    }),
  );
  const ids = await memberIds(deps.db);
  const candidates = accounts.map((account) => standingOf(deps, account, ids));
  return { candidates: candidates.sort((a, b) => (a.name ?? a.login).localeCompare(b.name ?? b.login)), problem: null };
}

/** BR-62: looks a login up on GitHub so the owner sees who it is before inviting. */
export async function findAccount(deps: MemberDeps, input: unknown): Promise<ServiceResult<InviteCandidate>> {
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
  return ok(standingOf(deps, user.value, await memberIds(deps.db)));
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
