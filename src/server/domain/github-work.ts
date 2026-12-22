import { addDays, isWorkingDay, today, weekStart, type IsoDate } from './calendar.ts';

/*
 * BR-51…BR-56: the rules that turn GitHub issues and pull requests into notd's issues, plan
 * items and log entries. Pure: no I/O.
 */

// The same unions as the database types; domain code does not import the db layer.
type IssuePriority = 'low' | 'medium' | 'high' | 'urgent';
type PlanHorizon = 'day' | 'week' | 'month';
type PlanItemStatus = 'planned' | 'in_progress' | 'done' | 'blocked';
type WorkKind = 'bug' | 'feature' | 'task';

/** A GitHub issue as the sync sees it: its own fields plus the project's field values. */
export type GitHubIssue = {
  readonly id: string;
  readonly url: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly open: boolean;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly assignees: readonly string[];
  /** The organisation issue type (Bug, Feature, Task, …), when set. */
  readonly type: string | null;
  readonly fields: ProjectFields;
};

/** The project fields notd reads (docs/07). Missing or unknown values are null. */
export type ProjectFields = {
  readonly status: string | null;
  readonly area: string | null;
  readonly priority: string | null;
  readonly startDate: IsoDate | null;
  readonly targetDate: IsoDate | null;
  /** The first day of the item's Week iteration. */
  readonly week: IsoDate | null;
};

export type GitHubPullRequest = {
  readonly id: string;
  readonly url: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly author: string | null;
  readonly mergedAt: string;
  readonly headRef: string;
  /** Issues linked in GitHub's sidebar or by keywords GitHub recognised. */
  readonly linkedIssueUrls: readonly string[];
};

export type IssueRef = { readonly owner: string; readonly repo: string; readonly number: number };

/** A published GitHub release (drafts are never read). */
export type GitHubRelease = {
  readonly id: string;
  readonly owner: string;
  readonly repo: string;
  readonly tagName: string;
  readonly notes: string;
  readonly publishedAt: string;
  readonly url: string;
};

export const summaryLimit = 2000;
const noteLimit = 1000;

/** The first paragraph of a body as plain text: what notd keeps instead of a copy (BR-27). */
export function summaryOf(body: string): string {
  const text = body.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n?/g, '\n');
  const paragraph = text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .find((part) => part !== '' && !/^#{1,6}\s/.test(part));
  const plain = (paragraph ?? '').replace(/\s+/g, ' ').trim();
  return plain.length > summaryLimit ? `${plain.slice(0, summaryLimit - 1)}…` : plain;
}

const keyword = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:([\w.-]+)\/([\w.-]+))?#(\d+)/gi;

/** BR-55: the issues a pull request says it finishes ("Fixes #12", "Closes owner/repo#3"). */
export function closingRefs(body: string, owner: string, repo: string): readonly IssueRef[] {
  const found = new Map<string, IssueRef>();
  for (const [, refOwner, refRepo, number] of body.matchAll(keyword)) {
    const ref = { owner: refOwner ?? owner, repo: refRepo ?? repo, number: Number(number) };
    found.set(issueKey(ref), ref);
  }
  return [...found.values()];
}

export function issueKey(ref: IssueRef): string {
  return `${ref.owner}/${ref.repo}#${String(ref.number)}`.toLowerCase();
}

/** `https://github.com/{owner}/{repo}/issues/{number}` → its parts, or null. */
export function issueRefFromUrl(url: string): IssueRef | null {
  const match = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/(\d+)$/.exec(url);
  return match === null ? null : { owner: match[1] ?? '', repo: match[2] ?? '', number: Number(match[3]) };
}

export type WorkNotes = { readonly summary: string; readonly cause: string; readonly fix: string };

/** BR-44 notes from a pull request body: its `Issue:`, `Cause:` and `Fix:` lines (bold or not). */
export function workNotesOf(body: string): WorkNotes {
  const line = (label: string): string => {
    const match = new RegExp(`^\\s*(?:[-*]\\s*)?\\*{0,2}${label}:\\*{0,2}[ \\t]*(.*)$`, 'im').exec(body);
    const value = (match?.[1] ?? '').replace(/\*\*/g, '').trim();
    return value.length > noteLimit ? `${value.slice(0, noteLimit - 1)}…` : value;
  };
  return { summary: line('Issue'), cause: line('Cause'), fix: line('Fix') };
}

const longLivedBranches = new Set(['dev', 'development', 'main', 'master', 'production', 'staging']);

/**
 * A merge from one long-lived branch into another, or a release-please release PR, is a
 * release, not new work (BR-55).
 */
export function isPromotion(pr: Pick<GitHubPullRequest, 'headRef'>): boolean {
  const head = pr.headRef.toLowerCase();
  return longLivedBranches.has(head) || head.startsWith('release-please--');
}

/** The day something happened, in the app time zone (BR-01). */
export function dayOf(instant: string, timeZone: string): IsoDate {
  return today(new Date(instant), timeZone);
}

/** BR-54: the deadline is the Target date, else the Friday of the item's week. */
export function deadlineOf(fields: ProjectFields): IsoDate | null {
  if (fields.targetDate !== null) {
    return fields.targetDate;
  }
  return fields.week === null ? null : addDays(weekStart(fields.week), 4);
}

const priorities: readonly IssuePriority[] = ['low', 'medium', 'high', 'urgent'];

/** BR-37: the Priority field; medium when it is not set. */
export function priorityOf(fields: ProjectFields): IssuePriority {
  const value = fields.priority?.trim().toLowerCase();
  return priorities.find((priority) => priority === value) ?? 'medium';
}

/** The project's Status as a plan item status. Done comes only from a log (BR-45). */
export function planStatusOf(fields: ProjectFields): Exclude<PlanItemStatus, 'done'> {
  const status = fields.status?.trim().toLowerCase() ?? '';
  if (status === 'in progress') {
    return 'in_progress';
  }
  return status === 'blocked' ? 'blocked' : 'planned';
}

export type Schedule = { readonly horizon: PlanHorizon; readonly periodStart: IsoDate; readonly dueDate: IsoDate };

/**
 * BR-53: where an issue sits in the plans. A Week puts it on that week's plan, due on its
 * Target date when that falls inside the week, else on Friday. A Target date alone puts it
 * on that day's plan; a weekend date goes to its week's plan, due Friday (BR-08).
 */
export function scheduleOf(fields: ProjectFields): Schedule | null {
  if (fields.week !== null) {
    const monday = weekStart(fields.week);
    const friday = addDays(monday, 4);
    const target = fields.targetDate;
    const dueDate = target !== null && target >= monday && target <= friday ? target : friday;
    return { horizon: 'week', periodStart: monday, dueDate };
  }
  if (fields.targetDate !== null) {
    if (isWorkingDay(fields.targetDate)) {
      return { horizon: 'day', periodStart: fields.targetDate, dueDate: fields.targetDate };
    }
    const monday = weekStart(fields.targetDate);
    return { horizon: 'week', periodStart: monday, dueDate: addDays(monday, 4) };
  }
  return null;
}

/** BR-54: what an open issue lacks before it can be copied. */
export function missingFor(issue: Pick<GitHubIssue, 'assignees' | 'fields'>): readonly string[] {
  const missing: string[] = [];
  if (issue.assignees.length === 0) {
    missing.push('an assignee');
  }
  if (deadlineOf(issue.fields) === null) {
    missing.push('a Target date or Week');
  }
  return missing;
}

/** BR-58: the kind of work from the GitHub issue type; other or missing types are unknown. */
export function kindOfIssueType(type: string | null): WorkKind | null {
  const name = type?.trim().toLowerCase() ?? '';
  return name === 'bug' || name === 'feature' || name === 'task' ? name : null;
}

/** BR-58: the kind of a pull request's work from its Conventional Commit title. */
export function kindOfTitle(title: string): WorkKind {
  const type = /^\s*([a-z]+)(?:\([^)]*\))?!?:/i.exec(title)?.[1]?.toLowerCase();
  if (type === 'feat') {
    return 'feature';
  }
  return type === 'fix' || type === 'perf' ? 'bug' : 'task';
}

/**
 * BR-59: the pull request numbers a release's notes list, in this repository: links to
 * `…/owner/repo/pull/12` or `…/owner/repo/issues/12` (semantic-release links them so), and
 * `(#12)` after a line's text.
 */
export function pullRequestNumbersIn(notes: string, owner: string, repo: string): readonly number[] {
  const numbers = new Set<number>();
  const base = `github.com/${owner}/${repo}/`.toLowerCase();
  for (const match of notes.matchAll(/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:pull|issues)\/(\d+)/gi)) {
    if (`github.com/${match[1] ?? ''}/${match[2] ?? ''}/`.toLowerCase() === base) {
      numbers.add(Number(match[3]));
    }
  }
  for (const match of notes.matchAll(/\(#(\d+)\)/g)) {
    numbers.add(Number(match[1]));
  }
  return [...numbers].sort((a, b) => a - b);
}

/** BR-59: how a copied release is named in notd, unique across a project's repositories. */
export function releaseVersion(repo: string, tagName: string): string {
  return `${repo} ${tagName}`;
}
