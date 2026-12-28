import 'server-only';
import type { Db } from '#src/server/db/client.ts';
import { isMember } from '#src/server/repositories/members.ts';
import {
  deleteExpiredSessions, deleteSession, findLiveSession, insertSession,
} from '#src/server/repositories/sessions.ts';
import { hashToken, randomToken, type RandomToken } from './tokens.ts';

export const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000;

/** BR-62: the owner (ALLOWED_GITHUB_USER_ID) runs settings and invites; members do the rest. */
export type Role = 'owner' | 'member';

export type Session = { readonly githubUserId: string; readonly expiresAt: Date; readonly role: Role };

/** BR-62: what this GitHub account may do here, or null when it may not sign in. */
export async function roleOf(db: Db, githubUserId: string | number, ownerUserId: number): Promise<Role | null> {
  if (String(githubUserId) === String(ownerUserId)) {
    return 'owner';
  }
  return (await isMember(db, githubUserId)) ? 'member' : null;
}

/** Creates a session and returns the raw token for the cookie. Only its hash is stored. */
export async function createSession(
  db: Db,
  githubUserId: number,
  now: Date,
  random: RandomToken = randomToken,
): Promise<{ readonly token: string; readonly expiresAt: Date }> {
  const token = random();
  const expiresAt = new Date(now.getTime() + sessionLifetimeMs);
  await insertSession(db, { tokenHash: hashToken(token), githubUserId, createdAt: now, expiresAt });
  // docs/02 §7.6: cheap cleanup on sign-in instead of a cron job.
  await deleteExpiredSessions(db, now);
  return { token, expiresAt };
}

/**
 * The live session for a cookie token, or `null` for missing, unknown or expired tokens, and
 * for a user who is no longer the owner or a member (owner changed, member removed).
 */
export async function findSession(
  db: Db,
  token: string | undefined,
  now: Date,
  ownerUserId: number,
): Promise<Session | null> {
  if (token === undefined || token.length === 0 || token.length > 200) {
    return null;
  }
  const session = await findLiveSession(db, hashToken(token), now);
  if (session === undefined) {
    return null;
  }
  const role = await roleOf(db, session.githubUserId, ownerUserId);
  return role === null ? null : { ...session, role };
}

export async function endSession(db: Db, token: string | undefined): Promise<void> {
  if (token !== undefined && token.length > 0) {
    await deleteSession(db, hashToken(token));
  }
}
