import type { PullRequestVM } from './common.ts';

export type AreaVM = { readonly id: string; readonly name: string; readonly isArchived: boolean };

export type SettingsVM = {
  readonly project: { readonly id: string; readonly name: string; readonly description: string; readonly isArchived: boolean };
  readonly areas: readonly AreaVM[];
  readonly github: GithubSettingsVM;
};

/** BR-51, BR-56: the GitHub Project a project follows and how its last sync went. */
export type GithubSettingsVM = {
  readonly owner: string;
  readonly projectNumber: string;
  readonly since: string;
  readonly isLinked: boolean;
  readonly lastRun: {
    readonly when: string;
    readonly outcome: 'ok' | 'failed' | 'running';
    readonly summary: string;
    readonly error: string;
  } | null;
  readonly waiting: readonly WaitingIssueVM[];
};

/** BR-54: an open GitHub issue not copied yet, and what it lacks. */
/** `repository`: owner/repo, read from the issue's address. */
export type WaitingIssueVM = { readonly url: string; readonly title: string; readonly missing: string; readonly repository: string };

export type PersonVM = { readonly id: string; readonly name: string; readonly githubLogin: string; readonly isArchived: boolean };

/** BR-62 */
export type MemberVM = { readonly id: string; readonly githubLogin: string; readonly invitedOn: string; readonly lastSignedIn: string | null };

/** BR-62: a GitHub account shown before inviting. */
export type GitHubAccountVM = {
  readonly login: string;
  readonly name: string | null;
  readonly avatarUrl: string | null;
  readonly profileUrl: string;
  readonly standing: 'owner' | 'member' | 'invitable';
};

/** BR-62: the organisation's people, and a login looked up by hand. */
export type InviteChoicesVM = {
  readonly organisation: { readonly accounts: readonly GitHubAccountVM[]; readonly problem: string | null };
  readonly lookup: { readonly query: string; readonly account: GitHubAccountVM | null; readonly problem: string | null };
};

export type PullRequestRowVM = PullRequestVM & { readonly owner: string };
