import type { ColumnType, Generated } from 'kysely';
import type { IsoDate } from '#src/server/domain/calendar.ts';

/*
 * Hand-written to match migrations (docs/02 §5.2). The schema contract test
 * (types.int.test.ts) compares `schemaContract` below with information_schema.
 */

/** Postgres `date`, returned by our type parser as the raw `YYYY-MM-DD` string. */
type DateColumn = ColumnType<IsoDate, IsoDate | string, IsoDate | string>;
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type CreatedAt = ColumnType<Date, Date | string | undefined, never>;

export type PlanHorizon = 'day' | 'week' | 'month';
export type PlanItemStatus = 'planned' | 'in_progress' | 'done' | 'blocked';
export type IssueStatus = 'open' | 'in_progress' | 'resolved';
export type IssuePriority = 'low' | 'medium' | 'high' | 'urgent';
/** BR-58: the kind of work, from GitHub. Null when unknown or written here. */
export type WorkKind = 'bug' | 'feature' | 'task';
export type PrState = 'open' | 'closed' | 'merged';
export type ReleaseStatus = 'planned' | 'released';
export type ReportKind = 'daily' | 'weekly' | 'monthly';

export type SessionsTable = {
  tokenHash: Buffer;
  githubUserId: ColumnType<string, number | string, never>;
  createdAt: CreatedAt;
  expiresAt: ColumnType<Date, Date, Date>;
};

export type ProjectsTable = {
  id: Generated<string>;
  slug: string;
  name: string;
  description: Generated<string>;
  archivedAt: Timestamp | null;
  /** BR-51: the GitHub Project this project follows, and the first day copied from it. */
  githubOwner: string | null;
  githubProjectNumber: number | null;
  githubSince: DateColumn | null;
  createdAt: CreatedAt;
  updatedAt: Timestamp;
};

export type AreasTable = {
  id: Generated<string>;
  projectId: string;
  name: string;
  position: number;
  archivedAt: Timestamp | null;
  createdAt: CreatedAt;
};

export type PeopleTable = {
  id: Generated<string>;
  name: string;
  /** BR-52 */
  githubLogin: Generated<string | null>;
  archivedAt: Timestamp | null;
  createdAt: CreatedAt;
};

export type PullRequestsTable = {
  id: Generated<string>;
  projectId: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
  state: PrState;
  fetchedAt: ColumnType<Date, Date, Date>;
  createdAt: CreatedAt;
};

export type IssuesTable = {
  id: Generated<string>;
  projectId: string;
  areaId: string | null;
  resolvedByPrId: string | null;
  title: string;
  description: Generated<string>;
  externalUrl: string | null;
  status: Generated<IssueStatus>;
  priority: Generated<IssuePriority>;
  assignedOn: DateColumn;
  deadline: DateColumn;
  resolvedOn: DateColumn | null;
  /** BR-53: set on issues copied from GitHub, which are read-only here. */
  githubId: Generated<string | null>;
  /** BR-58 */
  kind: Generated<WorkKind | null>;
  createdAt: CreatedAt;
  updatedAt: Timestamp;
};

export type IssueAssigneesTable = {
  issueId: string;
  personId: string;
};

export type PlansTable = {
  id: Generated<string>;
  projectId: string;
  horizon: PlanHorizon;
  periodStart: DateColumn;
  createdAt: CreatedAt;
};

export type PlanItemsTable = {
  id: Generated<string>;
  projectId: string;
  planId: string;
  areaId: string | null;
  issueId: string | null;
  title: string;
  /** BR-48: optional, plain text. */
  description: Generated<string>;
  status: Generated<PlanItemStatus>;
  dueDate: DateColumn;
  completedOn: DateColumn | null;
  position: Generated<number>;
  /** BR-53 */
  githubId: Generated<string | null>;
  createdAt: CreatedAt;
  updatedAt: Timestamp;
};

export type PlanItemAssigneesTable = {
  planItemId: string;
  personId: string;
};

export type PlanItemMovesTable = {
  id: Generated<string>;
  planItemId: string;
  fromPlanId: string;
  toPlanId: string;
  fromDue: DateColumn;
  toDue: DateColumn;
  movedAt: CreatedAt;
};

export type EntriesTable = {
  id: Generated<string>;
  projectId: string;
  workDate: DateColumn;
  description: string;
  areaId: string | null;
  pullRequestId: string | null;
  planItemId: string | null;
  issueId: string | null;
  /** BR-53 */
  githubId: Generated<string | null>;
  /** BR-58: from the pull request title when it names no issue. */
  kind: Generated<WorkKind | null>;
  createdAt: CreatedAt;
  updatedAt: Timestamp;
};

/** BR-17: the issues an entry relates to. */
export type EntryIssuesTable = {
  projectId: string;
  entryId: string;
  issueId: string;
  /** BR-44: short summaries — the full story lives on the pull requests. */
  summary: Generated<string>;
  cause: Generated<string>;
  fix: Generated<string>;
  /** BR-44: this entry fixes the issue (resolves it). */
  resolves: Generated<boolean>;
};

/** BR-17: the plan items an entry fulfils. */
export type EntryPlanItemsTable = {
  projectId: string;
  entryId: string;
  planItemId: string;
  /** BR-45: this entry finishes the plan item (marks it done). */
  completes: Generated<boolean>;
};

/** BR-46: the pull requests an entry's work went into — FE and BE can be two. */
export type EntryPullRequestsTable = {
  projectId: string;
  entryId: string;
  pullRequestId: string;
};

export type EntryPeopleTable = {
  entryId: string;
  personId: string;
};

export type ReleasesTable = {
  id: Generated<string>;
  projectId: string;
  version: string;
  status: Generated<ReleaseStatus>;
  targetDate: DateColumn | null;
  releasedOn: DateColumn | null;
  notes: Generated<string>;
  /** BR-59: set on releases copied from GitHub, which are read-only here. */
  githubId: Generated<string | null>;
  repository: Generated<string | null>;
  createdAt: CreatedAt;
  updatedAt: Timestamp;
};

export type ReleasePullRequestsTable = {
  projectId: string;
  releaseId: string;
  pullRequestId: string;
};

export type NotesTable = {
  id: Generated<string>;
  projectId: string;
  releaseId: string | null;
  pullRequestId: string | null;
  title: string;
  body: Generated<string>;
  createdAt: CreatedAt;
  updatedAt: Timestamp;
};

export type NoteLinksTable = {
  id: Generated<string>;
  noteId: string;
  label: string;
  url: string;
  position: Generated<number>;
};

export type ReportNotesTable = {
  projectId: string;
  kind: ReportKind;
  periodStart: DateColumn;
  body: string;
  updatedAt: Timestamp;
};

/** BR-56: one run of the GitHub sync for a project. */
export type GithubSyncRunsTable = {
  id: Generated<string>;
  projectId: string;
  startedAt: Generated<Date>;
  finishedAt: Timestamp | null;
  outcome: 'ok' | 'failed' | null;
  counts: ColumnType<Record<string, number>, string | undefined, string>;
  waiting: ColumnType<readonly GithubWaitingItem[], string | undefined, string>;
  error: string | null;
};

/** An open GitHub issue not copied yet, and what it lacks (BR-54). */
export type GithubWaitingItem = { readonly url: string; readonly title: string; readonly missing: readonly string[] };

/** BR-62: someone the owner invited; signs in with this GitHub account. */
export type MembersTable = {
  id: Generated<string>;
  githubUserId: ColumnType<string, number | string, never>;
  githubLogin: string;
  invitedAt: Generated<Date>;
  lastSignedInAt: Timestamp | null;
};

/** BR-63: an issue reported here and opened on GitHub, with its files in R2. */
export type IssueReportsTable = {
  id: Generated<string>;
  projectId: string;
  repository: string;
  title: string;
  githubIssueUrl: string;
  imageKey: string | null;
  videoKey: string | null;
  reportedBy: ColumnType<string, number | string, never>;
  createdAt: CreatedAt;
};

export type IssueReportMediaTable = {
  key: string;
  reportId: string;
  kind: 'image' | 'video';
  position: number;
};

export type Database = {
  sessions: SessionsTable;
  members: MembersTable;
  issueReports: IssueReportsTable;
  issueReportMedia: IssueReportMediaTable;
  projects: ProjectsTable;
  areas: AreasTable;
  people: PeopleTable;
  pullRequests: PullRequestsTable;
  issues: IssuesTable;
  issueAssignees: IssueAssigneesTable;
  plans: PlansTable;
  planItems: PlanItemsTable;
  planItemAssignees: PlanItemAssigneesTable;
  planItemMoves: PlanItemMovesTable;
  entries: EntriesTable;
  entryPeople: EntryPeopleTable;
  entryIssues: EntryIssuesTable;
  entryPlanItems: EntryPlanItemsTable;
  entryPullRequests: EntryPullRequestsTable;
  releases: ReleasesTable;
  releasePullRequests: ReleasePullRequestsTable;
  notes: NotesTable;
  noteLinks: NoteLinksTable;
  reportNotes: ReportNotesTable;
  githubSyncRuns: GithubSyncRunsTable;
};

type ColumnSpec = { readonly type: string; readonly nullable: boolean };

/*
 * The column list of every table, written to mirror the types above. Kept as data so the
 * contract test can compare it with information_schema; the `satisfies` clause makes the
 * compiler reject any table or column that exists here but not in `Database`, and vice versa.
 */
const date = { type: 'date', nullable: false } as const;
const dateNull = { type: 'date', nullable: true } as const;
const uuid = { type: 'uuid', nullable: false } as const;
const uuidNull = { type: 'uuid', nullable: true } as const;
const text = { type: 'text', nullable: false } as const;
const textNull = { type: 'text', nullable: true } as const;
const int = { type: 'integer', nullable: false } as const;
const tz = { type: 'timestamp with time zone', nullable: false } as const;
const tzNull = { type: 'timestamp with time zone', nullable: true } as const;
const userEnum = (nullable = false): ColumnSpec => ({ type: 'USER-DEFINED', nullable });

export const schemaContract = {
  sessions: { tokenHash: { type: 'bytea', nullable: false }, githubUserId: { type: 'bigint', nullable: false }, createdAt: tz, expiresAt: tz },
  members: { id: uuid, githubUserId: { type: 'bigint', nullable: false }, githubLogin: text, invitedAt: tz, lastSignedInAt: tzNull },
  issueReports: {
    id: uuid, projectId: uuid, repository: text, title: text, githubIssueUrl: text, imageKey: textNull, videoKey: textNull,
    reportedBy: { type: 'bigint', nullable: false }, createdAt: tz,
  },
  issueReportMedia: { key: text, reportId: uuid, kind: text, position: { type: 'smallint', nullable: false } },
  projects: {
    id: uuid, slug: text, name: text, description: text, archivedAt: tzNull,
    githubOwner: textNull, githubProjectNumber: { type: 'integer', nullable: true }, githubSince: dateNull, createdAt: tz, updatedAt: tz,
  },
  areas: { id: uuid, projectId: uuid, name: text, position: int, archivedAt: tzNull, createdAt: tz },
  people: { id: uuid, name: text, githubLogin: textNull, archivedAt: tzNull, createdAt: tz },
  pullRequests: { id: uuid, projectId: uuid, owner: text, repo: text, number: int, title: text, state: userEnum(), fetchedAt: tz, createdAt: tz },
  issues: {
    id: uuid, projectId: uuid, areaId: uuidNull, resolvedByPrId: uuidNull, title: text, description: text, externalUrl: textNull,
    status: userEnum(), priority: userEnum(), assignedOn: date, deadline: date, resolvedOn: dateNull, githubId: textNull, kind: textNull, createdAt: tz, updatedAt: tz,
  },
  issueAssignees: { issueId: uuid, personId: uuid },
  plans: { id: uuid, projectId: uuid, horizon: userEnum(), periodStart: date, createdAt: tz },
  planItems: {
    id: uuid, projectId: uuid, planId: uuid, areaId: uuidNull, issueId: uuidNull, title: text, description: text, status: userEnum(),
    dueDate: date, completedOn: dateNull, position: int, githubId: textNull, createdAt: tz, updatedAt: tz,
  },
  planItemAssignees: { planItemId: uuid, personId: uuid },
  planItemMoves: { id: uuid, planItemId: uuid, fromPlanId: uuid, toPlanId: uuid, fromDue: date, toDue: date, movedAt: tz },
  entries: {
    id: uuid, projectId: uuid, workDate: date, description: text, areaId: uuidNull, pullRequestId: uuidNull,
    planItemId: uuidNull, issueId: uuidNull, githubId: textNull, kind: textNull, createdAt: tz, updatedAt: tz,
  },
  entryPeople: { entryId: uuid, personId: uuid },
  entryIssues: { projectId: uuid, entryId: uuid, issueId: uuid, summary: text, cause: text, fix: text, resolves: { type: 'boolean', nullable: false } },
  entryPlanItems: { projectId: uuid, entryId: uuid, planItemId: uuid, completes: { type: 'boolean', nullable: false } },
  entryPullRequests: { projectId: uuid, entryId: uuid, pullRequestId: uuid },
  releases: {
    id: uuid, projectId: uuid, version: text, status: userEnum(), targetDate: dateNull, releasedOn: dateNull,
    notes: text, githubId: textNull, repository: textNull, createdAt: tz, updatedAt: tz,
  },
  releasePullRequests: { projectId: uuid, releaseId: uuid, pullRequestId: uuid },
  notes: { id: uuid, projectId: uuid, releaseId: uuidNull, pullRequestId: uuidNull, title: text, body: text, createdAt: tz, updatedAt: tz },
  noteLinks: { id: uuid, noteId: uuid, label: text, url: text, position: int },
  reportNotes: { projectId: uuid, kind: userEnum(), periodStart: date, body: text, updatedAt: tz },
  githubSyncRuns: {
    id: uuid, projectId: uuid, startedAt: tz, finishedAt: tzNull, outcome: textNull,
    counts: { type: 'jsonb', nullable: false }, waiting: { type: 'jsonb', nullable: false }, error: textNull,
  },
} as const satisfies { readonly [T in keyof Database]: { readonly [C in keyof Database[T]]-?: ColumnSpec } };
