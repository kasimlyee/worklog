import 'server-only';
import { appDb } from '#src/server/db/app-db.ts';
import type { Db } from '#src/server/db/client.ts';
import { today as todayIn, type IsoDate } from '#src/server/domain/calendar.ts';
import { env } from '#src/server/env.ts';
import { createGitHubClient } from '#src/server/github/client.ts';
import { createWorkClient } from '#src/server/github/work.ts';
import type { SyncDeps } from '#src/server/services/github-sync.ts';
import type { MemberDeps } from '#src/server/services/members.ts';
import type { PullRequestDeps } from '#src/server/services/pull-requests.ts';

/** BR-02: today in the app time zone, from the real clock. */
export function appToday(): IsoDate {
  return todayIn(new Date(), env().APP_TIME_ZONE);
}

/** Everything the PR-touching services need, wired to the real database and GitHub. */
export function appPullRequestDeps(): PullRequestDeps {
  const config = env();
  return {
    db: appDb(),
    github: createGitHubClient({ fetch, apiUrl: config.GITHUB_API_URL, token: config.GITHUB_PR_TOKEN }),
    allowedOrgs: config.GITHUB_ALLOWED_ORGS,
    now: () => new Date(),
  };
}

/** BR-51: the GitHub sync, wired to the real database and GitHub (read-only token). */
export function appSyncDeps(): SyncDeps {
  const config = env();
  return {
    db: appDb(),
    work: createWorkClient({ fetch, apiUrl: config.GITHUB_API_URL, token: config.GITHUB_PR_TOKEN }),
    timeZone: config.APP_TIME_ZONE,
    now: () => new Date(),
  };
}

/** BR-62: inviting members: the database, GitHub (to read the account) and the owner's id. */
export function appMemberDeps(): MemberDeps {
  const config = env();
  return {
    db: appDb(),
    github: createGitHubClient({ fetch, apiUrl: config.GITHUB_API_URL, token: config.GITHUB_PR_TOKEN }),
    ownerUserId: config.ALLOWED_GITHUB_USER_ID,
  };
}

export function appAllowedOrgs(): readonly string[] {
  return env().GITHUB_ALLOWED_ORGS;
}

/** The application database handle, for passing to services (adapters never query it). */
export function appDatabase(): Db {
  return appDb();
}

export function appTimeZone(): string {
  return env().APP_TIME_ZONE;
}
