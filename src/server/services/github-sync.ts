import 'server-only';
import * as z from 'zod';
import { ok, type Result } from '#src/lib/result.ts';
import type { Db } from '#src/server/db/client.ts';
import { isUniqueViolation } from '#src/server/db/errors.ts';
import type { GithubWaitingItem, IssueStatus } from '#src/server/db/types.ts';
import type { IsoDate } from '#src/server/domain/calendar.ts';
import {
  closingRefs, currentRef, dayOf, deadlineOf, isPromotion, issueKey, issueRefFromUrl, missingFor, planStatusOf, priorityOf,
  kindOfIssueType, kindOfTitle, pullRequestNotes, pullRequestNumbersIn, releaseVersion, repoKey, scheduleOf, summaryOf,
  type RepoName, type RepoRename, type WorkNotes,
  type GitHubIssue, type GitHubPullRequest, type GitHubRelease,
} from '#src/server/domain/github-work.ts';
import type { GitHubErrorCode } from '#src/server/github/client.ts';
import type { WorkClient } from '#src/server/github/work.ts';
import { insertEntry, type IssueLink } from '#src/server/repositories/entries.ts';
import {
  countHandWrittenRows, deleteProjectWork, fillEntryNotes, finishSyncRun, hasHandWrittenPlanItem, insertPersonForLogin, insertSyncRun, selectEntryByGithubId, selectIssueArea, selectIssueAssigneeIds,
  selectIssueAssigneeLogins, selectIssueDates, selectIssueForGithub, selectIssuesByUrl, selectLinkedProjects, selectPeopleLogins,
  selectLatestSyncRun, selectPlanItemAssigneeIds, selectPlanItemByGithubId, selectPullRequestIdsByNumbers, selectReleaseByGithubId, selectStoredRepositories, setEntryGithubId, setEntryKind, setIssueGithubId, setPlanItemGithub, setReleaseGithub,
  moveLinkNotesToEntry, renameRepository, replaceClosedEntryWithPullRequest, selectClosedEntriesFixedByPullRequests, selectMultiIssueEntriesWithLinkNotes,
  updateProjectGithub, type LinkedProject, type RemovedCopies, type SyncRunRow,
} from '#src/server/repositories/github-sync.ts';
import { insertIssue, updateIssueRow, updateIssueStatus } from '#src/server/repositories/issues.ts';
import { deletePlanItemRow, getOrCreatePlan, insertPlanItem, moveItem, updatePlanItemRow, updatePlanItemStatus } from '#src/server/repositories/plans.ts';
import { insertArea, selectAreas, selectProject } from '#src/server/repositories/projects.ts';
import { insertPullRequest, selectPullRequestByRef } from '#src/server/repositories/pull-requests.ts';
import { insertRelease, updateReleaseRow } from '#src/server/repositories/releases.ts';
import { applyClosures } from './entries.ts';
import { conflict, invalid, notFound, parseInput, type ServiceResult } from './errors.ts';
import { isUuid, optionalDate } from './fields.ts';
import { gitHubMessage } from './pull-requests.ts';

/*
 * BR-51…BR-56: GitHub holds the work and notd copies it. Each run reads the project's
 * GitHub Project and the pull requests merged in its repositories since `githubSince`,
 * then, in one transaction, brings notd's issues, plan items and log entries in line.
 * Copied rows keep their GitHub id and are read-only here. Nothing is written to GitHub.
 */

export type SyncDeps = {
  readonly db: Db;
  readonly work: WorkClient;
  readonly timeZone: string;
  readonly now: () => Date;
};

export type SyncCounts = {
  readonly issuesAdded: number;
  readonly issuesUpdated: number;
  readonly planItemsAdded: number;
  readonly planItemsMoved: number;
  readonly entriesAdded: number;
  readonly issuesClosed: number;
  readonly releasesAdded: number;
  /** BR-60: copied entries given notes they did not have. */
  readonly notesAdded: number;
  /** BR-61: repositories renamed on GitHub whose rows here took the new name. */
  readonly repositoriesRenamed: number;
  readonly waiting: number;
};

export type SyncSummary = { readonly project: string; readonly counts: SyncCounts; readonly waiting: readonly GithubWaitingItem[] };

type MutableCounts = { -readonly [K in keyof SyncCounts]: number };

const issueTitleLimit = 200;
const planTitleLimit = 300;
const prTitleLimit = 500;
const entryLimit = 2000;
const releaseVersionLimit = 50;
const releaseNotesLimit = 20000;

/** The text, or the fallback when the text is blank. */
const orElse = (text: string, fallback: string): string => (text.trim() === '' ? fallback : text.trim());
const clip = (text: string, limit: number): string => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
const issueUrl = (owner: string, repo: string, number: number): string => `https://github.com/${owner}/${repo}/issues/${String(number)}`;

/** Thrown inside the transaction to undo a dry run after counting. */
class DryRun extends Error {
  readonly summary: SyncSummary;
  constructor(summary: SyncSummary) {
    super('dry run');
    this.summary = summary;
  }
}

/** Run inside one transaction: everything a sync writes for one project. */
class ProjectSync {
  readonly counts: MutableCounts = {
    issuesAdded: 0, issuesUpdated: 0, planItemsAdded: 0, planItemsMoved: 0, entriesAdded: 0, issuesClosed: 0, releasesAdded: 0, notesAdded: 0,
    repositoriesRenamed: 0, waiting: 0,
  };
  readonly waiting: GithubWaitingItem[] = [];
  private readonly people = new Map<string, string>();
  private readonly areas = new Map<string, Map<string, string>>();

  private readonly trx: Db;
  private readonly project: LinkedProject;
  private readonly timeZone: string;
  private readonly now: Date;
  private readonly renames: ReadonlyMap<string, RepoRename>;

  constructor(trx: Db, project: LinkedProject, timeZone: string, now: Date, renames: ReadonlyMap<string, RepoRename>) {
    this.trx = trx;
    this.project = project;
    this.timeZone = timeZone;
    this.now = now;
    this.renames = renames;
  }

  /** BR-61: rows that name a renamed repository take its current name, before anything is matched. */
  async renameRepositories(): Promise<void> {
    for (const rename of this.renames.values()) {
      const rows = await renameRepository(this.trx, rename);
      if (rows.pullRequests + rows.issues + rows.releases > 0) {
        this.counts.repositoriesRenamed += 1;
      }
    }
  }

  async loadPeople(): Promise<void> {
    for (const person of await selectPeopleLogins(this.trx)) {
      if (person.githubLogin !== null) {
        this.people.set(person.githubLogin.toLowerCase(), person.id);
      }
    }
  }

  /** BR-52: the person behind a login; a new person (named by the login) when nobody has it. */
  async person(login: string): Promise<string> {
    const key = login.toLowerCase();
    const known = this.people.get(key);
    if (known !== undefined) {
      return known;
    }
    const id = await insertPersonForLogin(this.trx, login);
    this.people.set(key, id);
    return id;
  }

  async peopleOf(logins: readonly string[]): Promise<string[]> {
    const ids: string[] = [];
    for (const login of logins) {
      ids.push(await this.person(login));
    }
    return [...new Set(ids)];
  }

  /** The project's area with this name (FE, BE, General), created when it does not exist yet. */
  async area(projectId: string, name: string | null): Promise<string | null> {
    if (name === null || name.trim() === '') {
      return null;
    }
    let byName = this.areas.get(projectId);
    if (byName === undefined) {
      byName = new Map((await selectAreas(this.trx, projectId, true)).map((area) => [area.name.toLowerCase(), area.id]));
      this.areas.set(projectId, byName);
    }
    const key = name.trim().toLowerCase();
    const known = byName.get(key);
    if (known !== undefined) {
      return known;
    }
    const created = await insertArea(this.trx, projectId, clip(name.trim(), 60));
    byName.set(key, created.id);
    return created.id;
  }

  /** BR-53, BR-54: one GitHub issue into notd's issues and plans. */
  async issue(issue: GitHubIssue, prAuthor: string | undefined): Promise<void> {
    const existing = await selectIssueForGithub(this.trx, issue.id, issue.url);
    const closedOn = issue.closedAt === null ? null : dayOf(issue.closedAt, this.timeZone);
    if (existing === undefined) {
      if (issue.open) {
        const missing = missingFor(issue);
        if (missing.length > 0) {
          this.waiting.push({ url: issue.url, title: clip(issue.title, issueTitleLimit), missing });
          this.counts.waiting += 1;
          return;
        }
      } else if (closedOn === null || closedOn < this.project.githubSince) {
        return; // Finished before notd followed GitHub: history it never had.
      }
    }
    const projectId = existing?.projectId ?? this.project.id;
    const logins = issue.assignees.length > 0 ? issue.assignees : prAuthor === undefined ? [] : [prAuthor];
    const personIds = await this.peopleOf(logins);
    const createdOn = dayOf(issue.createdAt, this.timeZone);
    const deadline = deadlineOf(issue.fields) ?? closedOn;
    const values = {
      title: clip(orElse(issue.title, `${issue.repo}#${String(issue.number)}`), issueTitleLimit),
      description: summaryOf(issue.body),
      priority: priorityOf(issue.fields),
      externalUrl: issue.url,
      areaId: await this.area(projectId, issue.fields.area),
      kind: kindOfIssueType(issue.type),
    };

    let issueId: string;
    let status: IssueStatus;
    if (existing === undefined) {
      if (deadline === null || personIds.length === 0) {
        return; // A closed issue with nobody on it and no date: nothing to report it under.
      }
      const assignedOn = (issue.fields.startDate ?? createdOn) <= deadline ? (issue.fields.startDate ?? createdOn) : deadline;
      issueId = await insertIssue(this.trx, projectId, { ...values, assignedOn, deadline }, personIds);
      await setIssueGithubId(this.trx, issueId, issue.id);
      status = 'open';
      this.counts.issuesAdded += 1;
    } else {
      issueId = existing.id;
      status = existing.status;
      if (existing.githubId === null) {
        await setIssueGithubId(this.trx, issueId, issue.id);
      }
      const current = await selectIssueDates(this.trx, issueId);
      const newDeadline = deadlineOf(issue.fields) ?? current.deadline;
      const startOn = issue.fields.startDate ?? current.assignedOn;
      const keepPeople = personIds.length > 0 ? personIds : await selectIssueAssigneeIds(this.trx, issueId);
      await updateIssueRow(
        this.trx,
        projectId,
        issueId,
        { ...values, assignedOn: startOn <= newDeadline ? startOn : newDeadline, deadline: newDeadline },
        keepPeople,
      );
      this.counts.issuesUpdated += 1;
    }

    // GitHub decides whether it is open: a reopened issue reopens here too.
    if (issue.open) {
      const wanted: IssueStatus = planStatusOf(issue.fields) === 'planned' ? 'open' : 'in_progress';
      if (status !== wanted) {
        await updateIssueStatus(this.trx, projectId, issueId, { status: wanted, resolvedOn: null, resolvedByPrId: null });
      }
    }
    // Work finished before notd followed GitHub keeps the plans it had: no new items in past weeks.
    if (issue.open || (closedOn !== null && closedOn >= this.project.githubSince)) {
      await this.planItem(issue, projectId, issueId, closedOn, values, personIds);
    }
  }

  /** BR-53: the issue's place in the day or week plan, from its Week or Target date. */
  private async planItem(
    issue: GitHubIssue,
    projectId: string,
    issueId: string,
    closedOn: IsoDate | null,
    issueValues: { readonly title: string; readonly description: string; readonly areaId: string | null },
    personIds: readonly string[],
  ): Promise<void> {
    const schedule = scheduleOf(issue.fields);
    const existing = await selectPlanItemByGithubId(this.trx, issue.id);
    if (schedule === null) {
      return; // Unscheduled: an item it already has stays where it was.
    }
    if (await hasHandWrittenPlanItem(this.trx, issueId)) {
      // Already planned here by hand: a second item would count the work twice.
      if (existing !== undefined) {
        await deletePlanItemRow(this.trx, projectId, existing.id);
      }
      return;
    }
    const plan = await getOrCreatePlan(this.trx, projectId, schedule.horizon, schedule.periodStart);
    const values = { title: clip(issueValues.title, planTitleLimit), description: issueValues.description, areaId: issueValues.areaId, issueId };
    if (existing === undefined) {
      const itemId = await insertPlanItem(this.trx, projectId, plan.id, { ...values, dueDate: schedule.dueDate }, personIds);
      await setPlanItemGithub(this.trx, itemId, issue.id, planStatusOf(issue.fields));
      if (closedOn !== null) {
        await updatePlanItemStatus(this.trx, projectId, itemId, 'done', closedOn);
      }
      this.counts.planItemsAdded += 1;
      return;
    }
    if (existing.planId !== plan.id || existing.dueDate !== schedule.dueDate) {
      await moveItem(this.trx, projectId, existing.id, {
        fromPlanId: existing.planId, toPlanId: plan.id, fromDue: existing.dueDate, toDue: schedule.dueDate,
      });
      this.counts.planItemsMoved += 1;
    }
    await updatePlanItemRow(this.trx, projectId, existing.id, values, personIds.length > 0 ? personIds : await selectPlanItemAssigneeIds(this.trx, existing.id));
    if (existing.status !== 'done') {
      // A closed issue finishes its item on the day it closed, even when it closed in an earlier run.
      if (closedOn !== null) {
        await updatePlanItemStatus(this.trx, projectId, existing.id, 'done', closedOn);
      } else if (issue.open) {
        await updatePlanItemStatus(this.trx, projectId, existing.id, planStatusOf(issue.fields), null);
      }
    }
  }

  /** The pull request's row in a project, added once (BR-25). */
  private async pullRequestId(projectId: string, pr: GitHubPullRequest): Promise<string> {
    const ref = { owner: pr.owner, repo: pr.repo, number: pr.number };
    const inserted = await insertPullRequest(this.trx, {
      projectId, ...ref, title: clip(orElse(pr.title, `#${String(pr.number)}`), prTitleLimit), state: 'merged', fetchedAt: this.now,
    });
    const row = inserted ?? (await selectPullRequestByRef(this.trx, projectId, ref));
    if (row === undefined) {
      throw new Error('Pull request row vanished right after creation');
    }
    return row.id;
  }

  /**
   * BR-55: a merged pull request is a log entry on its merge day that fixes the issues it
   * names. The entry goes to this project; issues it names in another project get an entry
   * there too. Each is written once; later runs only fill in notes it lacked (BR-60).
   */
  async pullRequest(pr: GitHubPullRequest): Promise<void> {
    const named = new Map<string, string>();
    for (const ref of closingRefs(pr.body, pr.owner, pr.repo).map((found) => currentRef(found, this.renames))) {
      named.set(issueKey(ref), issueUrl(ref.owner, ref.repo, ref.number));
    }
    for (const url of pr.linkedIssueUrls) {
      const found = issueRefFromUrl(url);
      if (found !== null) {
        const ref = currentRef(found, this.renames);
        named.set(issueKey(ref), issueUrl(ref.owner, ref.repo, ref.number));
      }
    }
    const issues = await selectIssuesByUrl(this.trx, [...named.values()]);
    const byProject = new Map<string, string[]>();
    for (const issue of issues) {
      const ids = byProject.get(issue.projectId) ?? [];
      if (!ids.includes(issue.id)) {
        ids.push(issue.id);
      }
      byProject.set(issue.projectId, ids);
    }
    if (!byProject.has(this.project.id)) {
      byProject.set(this.project.id, []);
    }

    const workDate = dayOf(pr.mergedAt, this.timeZone);
    for (const [projectId, issueIds] of byProject) {
      const githubId = projectId === this.project.id ? pr.id : `${pr.id}@${projectId}`;
      const copied = await selectEntryByGithubId(this.trx, githubId);
      if (copied !== undefined) {
        if (copied.kind === null && !copied.linksIssues) {
          await setEntryKind(this.trx, copied.id, kindOfTitle(pr.title));
        }
        const onIssue = copied.issueCount === 1;
        const notes = pullRequestNotes(pr.body, pr.title, onIssue);
        if (hasNotes(notes) && (await fillEntryNotes(this.trx, copied.id, onIssue, notes, entryDescription(pr, notes, onIssue)))) {
          this.counts.notesAdded += 1;
        }
        continue;
      }
      // One pull request's notes go on its one issue, or once on the entry when it fixes several.
      const onIssue = issueIds.length === 1;
      const notes = pullRequestNotes(pr.body, pr.title, onIssue);
      const logins = pr.author === null ? await selectIssueAssigneeLogins(this.trx, issueIds) : [pr.author];
      const personIds = await this.peopleOf(logins);
      if (personIds.length === 0) {
        continue; // A bot's change nobody is assigned to: not anyone's work.
      }
      const description = entryDescription(pr, notes, onIssue);
      const issueNotes = onIssue ? notes : { summary: '', cause: '', fix: '' };
      const links: IssueLink[] = issueIds.map((issueId) => ({ issueId, ...issueNotes, resolves: true }));
      // An entry that fixes issues takes their kind; one that names none is its title's kind (BR-58).
      const values = { workDate, description, areaId: await this.firstIssueArea(issueIds), kind: issueIds.length === 0 ? kindOfTitle(pr.title) : null };
      const entryLinks = { personIds, pullRequestIds: [await this.pullRequestId(projectId, pr)], planItems: [], issues: links };
      const entryId = await insertEntry(this.trx, projectId, values, entryLinks);
      await setEntryGithubId(this.trx, entryId, githubId);
      await applyClosures(this.trx, projectId, values, entryLinks);
      // An issue seen closed before its pull request was got a "Closed on GitHub" entry; this one replaces it.
      for (const closed of await selectClosedEntriesFixedByPullRequests(this.trx, projectId, issueIds)) {
        await replaceClosedEntryWithPullRequest(this.trx, projectId, closed);
      }
      this.counts.entriesAdded += 1;
      this.counts.issuesClosed += links.length;
    }
  }

  private async firstIssueArea(issueIds: readonly string[]): Promise<string | null> {
    const first = issueIds[0];
    return first === undefined ? null : await selectIssueArea(this.trx, first);
  }

  /**
   * BR-55: an issue closed on GitHub that no merged pull request finished is closed here by a
   * log entry on the day it was closed, by its assignees.
   */
  async closedWithoutPullRequest(issue: GitHubIssue): Promise<void> {
    if (issue.open || issue.closedAt === null) {
      return;
    }
    const copied = await selectIssueForGithub(this.trx, issue.id, issue.url);
    if (copied === undefined || copied.status === 'resolved') {
      return;
    }
    const personIds = await this.peopleOf(issue.assignees);
    const finalIds = personIds.length > 0 ? personIds : await selectIssueAssigneeIds(this.trx, copied.id);
    if (finalIds.length === 0) {
      return;
    }
    const githubId = `closed:${issue.id}`;
    if ((await selectEntryByGithubId(this.trx, githubId)) !== undefined) {
      return;
    }
    const values = {
      workDate: dayOf(issue.closedAt, this.timeZone),
      description: clip(`Closed on GitHub: ${issue.title.trim()}`, entryLimit),
      areaId: await this.firstIssueArea([copied.id]),
    };
    const links = { personIds: finalIds, pullRequestIds: [], planItems: [], issues: [{ issueId: copied.id, summary: '', cause: '', fix: '', resolves: true }] };
    const entryId = await insertEntry(this.trx, copied.projectId, values, links);
    await setEntryGithubId(this.trx, entryId, githubId);
    await applyClosures(this.trx, copied.projectId, values, links);
    this.counts.entriesAdded += 1;
    this.counts.issuesClosed += 1;
  }

  /**
   * BR-59: a published GitHub release is a released notd release named by its repository and
   * tag, on the day it was published, with its notes and the pull requests they list.
   */
  async release(release: GitHubRelease): Promise<void> {
    const ref = { owner: release.owner, repo: release.repo };
    const existing = await selectReleaseByGithubId(this.trx, release.id);
    const projectId = existing?.projectId ?? this.project.id;
    const numbers = pullRequestNumbersIn(release.notes, release.owner, release.repo);
    const pullRequestIds = await selectPullRequestIdsByNumbers(this.trx, projectId, ref, numbers);
    const values = {
      version: clip(releaseVersion(release.repo, release.tagName), releaseVersionLimit),
      status: 'released' as const,
      targetDate: null,
      releasedOn: dayOf(release.publishedAt, this.timeZone),
      notes: clip(release.notes, releaseNotesLimit),
    };
    if (existing !== undefined) {
      await updateReleaseRow(this.trx, projectId, existing.id, values, pullRequestIds);
      return;
    }
    const releaseId = await insertRelease(this.trx, projectId, values, pullRequestIds);
    await setReleaseGithub(this.trx, releaseId, release.id, `${release.owner}/${release.repo}`);
    this.counts.releasesAdded += 1;
  }
}

export type SyncError = { readonly code: 'github'; readonly message: string };

type Work = {
  readonly issues: readonly GitHubIssue[];
  readonly pulls: readonly GitHubPullRequest[];
  readonly releases: readonly GitHubRelease[];
  readonly renames: ReadonlyMap<string, RepoRename>;
};

/**
 * BR-61: the repositories notd's rows or the pull requests name that are not on the GitHub
 * Project, looked up on GitHub (which follows renames); those with a new name are renames.
 */
async function findRenames(
  deps: SyncDeps,
  project: LinkedProject,
  current: readonly RepoName[],
  pulls: readonly GitHubPullRequest[],
): Promise<Result<ReadonlyMap<string, RepoRename>, GitHubErrorCode>> {
  const known = new Set(current.map(repoKey));
  const owner = project.githubOwner.toLowerCase();
  const candidates = new Map<string, RepoName>();
  const consider = (name: RepoName): void => {
    if (name.owner.toLowerCase() === owner && !known.has(repoKey(name))) {
      candidates.set(repoKey(name), { owner: name.owner, repo: name.repo });
    }
  };
  for (const stored of await selectStoredRepositories(deps.db, project.githubOwner)) {
    consider(stored);
  }
  for (const pr of pulls) {
    closingRefs(pr.body, pr.owner, pr.repo).forEach(consider);
  }
  const renames = new Map<string, RepoRename>();
  for (const [key, from] of candidates) {
    const found = await deps.work.fetchRepository(from.owner, from.repo);
    if (!found.ok) {
      return found;
    }
    if (found.value !== null && repoKey(found.value) !== key) {
      renames.set(key, { from, to: found.value });
    }
  }
  return ok(renames);
}

async function fetchWork(deps: SyncDeps, project: LinkedProject): Promise<({ ok: true } & Work) | { ok: false; code: GitHubErrorCode }> {
  const snapshot = await deps.work.fetchProject(project.githubOwner, project.githubProjectNumber);
  if (!snapshot.ok) {
    return { ok: false, code: snapshot.error };
  }
  const pulls: GitHubPullRequest[] = [];
  const releases: GitHubRelease[] = [];
  for (const repository of snapshot.value.repositories) {
    const merged = await deps.work.fetchMergedPullRequests(repository.owner, repository.repo, project.githubSince);
    if (!merged.ok) {
      return { ok: false, code: merged.error };
    }
    pulls.push(...merged.value.filter((pr) => !isPromotion(pr)));
    const published = await deps.work.fetchReleases(repository.owner, repository.repo, project.githubSince);
    if (!published.ok) {
      return { ok: false, code: published.error };
    }
    releases.push(...published.value);
  }
  pulls.sort((a, b) => a.mergedAt.localeCompare(b.mergedAt));
  releases.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  const renames = await findRenames(deps, project, snapshot.value.repositories, pulls);
  if (!renames.ok) {
    return { ok: false, code: renames.error };
  }
  return { ok: true, issues: snapshot.value.issues, pulls, releases, renames: renames.value };
}

/** BR-51…BR-56: brings one project in line with its GitHub Project. `dryRun` counts and writes nothing. */
export async function syncProject(
  deps: SyncDeps,
  project: LinkedProject,
  { dryRun = false }: { readonly dryRun?: boolean } = {},
): Promise<Result<SyncSummary, SyncError>> {
  const runId = dryRun ? null : await insertSyncRun(deps.db, project.id);
  const fail = async (message: string): Promise<Result<SyncSummary, SyncError>> => {
    if (runId !== null) {
      await finishSyncRun(deps.db, runId, { outcome: 'failed', counts: {}, waiting: [], error: message.slice(0, 1000) });
    }
    return { ok: false, error: { code: 'github', message } };
  };

  const work = await fetchWork(deps, project);
  if (!work.ok) {
    return await fail(gitHubMessage(work.code));
  }
  // The author of the pull request that finished an issue stands in for missing assignees.
  const finishedBy = new Map<string, string>();
  for (const pr of work.pulls) {
    for (const ref of closingRefs(pr.body, pr.owner, pr.repo)) {
      if (pr.author !== null) {
        finishedBy.set(issueKey(currentRef(ref, work.renames)), pr.author);
      }
    }
  }

  try {
    const summary = await deps.db.transaction().execute(async (trx) => {
      const sync = new ProjectSync(trx, project, deps.timeZone, deps.now(), work.renames);
      await sync.renameRepositories();
      await sync.loadPeople();
      for (const issue of work.issues) {
        await sync.issue(issue, finishedBy.get(issueKey(issue)));
      }
      for (const pr of work.pulls) {
        await sync.pullRequest(pr);
      }
      for (const issue of work.issues) {
        await sync.closedWithoutPullRequest(issue);
      }
      for (const release of work.releases) {
        await sync.release(release);
      }
      const result: SyncSummary = { project: project.name, counts: { ...sync.counts }, waiting: sync.waiting };
      if (dryRun) {
        throw new DryRun(result);
      }
      return result;
    });
    if (runId !== null) {
      await finishSyncRun(deps.db, runId, { outcome: 'ok', counts: summary.counts, waiting: summary.waiting, error: null });
    }
    return ok(summary);
  } catch (error) {
    if (error instanceof DryRun) {
      return ok(error.summary);
    }
    return await fail(error instanceof Error ? error.message : 'The sync failed.');
  }
}

/** Every project that follows a GitHub Project, one after another (or just one). */
export async function syncProjects(
  deps: SyncDeps,
  options: { readonly projectId?: string; readonly dryRun?: boolean } = {},
): Promise<readonly Result<SyncSummary, SyncError>[]> {
  const results: Result<SyncSummary, SyncError>[] = [];
  for (const project of await selectLinkedProjects(deps.db, options.projectId)) {
    results.push(await syncProject(deps, project, { dryRun: options.dryRun ?? false }));
  }
  return results;
}

const linkInput = z.object({
  githubOwner: z
    .string()
    .trim()
    .max(39, 'A GitHub organisation name is at most 39 characters.')
    .regex(/^[A-Za-z0-9-]*$/, 'Letters, digits and dashes only.'),
  githubProjectNumber: z
    .string()
    .trim()
    .regex(/^\d{0,6}$/, 'The number in the project’s address, e.g. 3.'),
  githubSince: optionalDate('Copy work from'),
});

/**
 * BR-51: link a project to a GitHub Project (organisation, number, first day to copy), or
 * unlink it by leaving all three empty. The organisation must be one notd may read.
 */
export async function linkGithubProject(
  db: Db,
  allowedOrgs: readonly string[],
  projectId: string,
  input: unknown,
): Promise<ServiceResult<{ readonly id: string }>> {
  if (!isUuid(projectId)) {
    return notFound;
  }
  const parsed = parseInput(linkInput, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { githubOwner, githubProjectNumber, githubSince } = parsed.value;
  const blank = githubOwner === '' && githubProjectNumber === '' && githubSince === null;
  if (blank) {
    return (await updateProjectGithub(db, projectId, { githubOwner: null, githubProjectNumber: null, githubSince: null }))
      ? ok({ id: projectId })
      : notFound;
  }
  const errors: Record<string, string> = {};
  if (githubOwner === '') {
    errors['githubOwner'] = 'Enter the GitHub organisation.';
  } else if (!allowedOrgs.includes(githubOwner.toLowerCase())) {
    errors['githubOwner'] = 'Worklog may not read this organisation (GITHUB_ALLOWED_ORGS).';
  }
  if (githubProjectNumber === '' || Number(githubProjectNumber) < 1) {
    errors['githubProjectNumber'] = 'Enter the project number.';
  }
  if (githubSince === null) {
    errors['githubSince'] = 'Enter the first day to copy work from.';
  }
  if (Object.keys(errors).length > 0 || githubSince === null) {
    return invalid(errors);
  }
  try {
    return (await updateProjectGithub(db, projectId, { githubOwner, githubProjectNumber: Number(githubProjectNumber), githubSince }))
      ? ok({ id: projectId })
      : notFound;
  } catch (error) {
    if (isUniqueViolation(error, 'projects_github_project_unique')) {
      return invalid({ githubProjectNumber: 'Another project already follows this GitHub Project.' });
    }
    throw error;
  }
}

/**
 * BR-57: a project that no longer follows GitHub can drop the rows it copied, so another
 * project can copy them instead. Refused while it still follows GitHub, and refused when it
 * holds anything written here, so no hand-written work is ever removed.
 */
export async function removeGithubCopies(db: Db, projectId: string): Promise<ServiceResult<RemovedCopies>> {
  if (!isUuid(projectId)) {
    return notFound;
  }
  return await db.transaction().execute(async (trx) => {
    const project = await selectProject(trx, projectId);
    if (project === undefined) {
      return notFound;
    }
    if (project.githubOwner !== null) {
      return conflict('Stop following the GitHub Project first.');
    }
    if ((await countHandWrittenRows(trx, projectId)) > 0) {
      return conflict('This project has work written here, so its rows are kept.');
    }
    return ok(await deleteProjectWork(trx, projectId));
  });
}

export type GithubSettings = {
  readonly owner: string | null;
  readonly projectNumber: number | null;
  readonly since: string | null;
  readonly lastRun: SyncRunRow | null;
};

export async function getGithubSettings(db: Db, projectId: string): Promise<GithubSettings | null> {
  const project = await selectProject(db, projectId);
  if (project === undefined) {
    return null;
  }
  return {
    owner: project.githubOwner,
    projectNumber: project.githubProjectNumber,
    since: project.githubSince,
    lastRun: (await selectLatestSyncRun(db, projectId)) ?? null,
  };
}

export type RepeatedNotesRepair = {
  readonly entryId: string;
  readonly workDate: IsoDate;
  readonly title: string;
  readonly issues: number;
  /** Why it was left alone; null when it is (or would be) repaired. */
  readonly skipped: 'notes differ' | 'text already has notes' | null;
};

/**
 * BR-60 repair for entries copied before notes went once on the entry: a pull request entry that
 * fixes several issues, with the same notes on every issue link, gets them once in its text and
 * the links are cleared. Links whose notes differ were edited by someone and are left alone.
 */
export async function repairRepeatedPullRequestNotes(
  db: Db,
  projectId: string,
  options: { readonly dryRun: boolean },
): Promise<readonly RepeatedNotesRepair[]> {
  return await db.transaction().execute(async (trx) => {
    const repairs: RepeatedNotesRepair[] = [];
    for (const entry of await selectMultiIssueEntriesWithLinkNotes(trx, projectId)) {
      const [first] = entry.links;
      const [title = '', ...textNotes] = entry.description.split('\n');
      const same = first !== undefined && entry.links.every((link) => link.summary === first.summary && link.cause === first.cause && link.fix === first.fix);
      const lines = first === undefined ? [] : ([['Issue', first.summary], ['Cause', first.cause], ['Fix', first.fix]] as const).flatMap(([label, text]) => (text === '' ? [] : [`${label}: ${text}`]));
      const repaired = clip(`${title}\n${lines.join('\n')}`, entryLimit);
      // A later sync may already have written the same notes into the text: then only the links are cleared.
      const textHasThem = textNotes.length > 0 && entry.description === repaired;
      const skipped = !same ? 'notes differ' : textNotes.length > 0 && !textHasThem ? 'text already has notes' : null;
      repairs.push({ entryId: entry.id, workDate: entry.workDate, title, issues: entry.links.length, skipped });
      if (skipped === null && !options.dryRun) {
        await moveLinkNotesToEntry(trx, entry.id, repaired);
      }
    }
    return repairs;
  });
}

export type DoubleClosure = { readonly entryId: string; readonly workDate: IsoDate; readonly title: string };

/**
 * BR-55 repair for issues closed twice: a "Closed on GitHub" entry whose issue a pull request's
 * entry also fixes is removed, and the issue is credited to that pull request.
 */
export async function removeClosedEntriesFixedByPullRequests(
  db: Db,
  projectId: string,
  options: { readonly dryRun: boolean },
): Promise<readonly DoubleClosure[]> {
  return await db.transaction().execute(async (trx) => {
    const found = await selectClosedEntriesFixedByPullRequests(trx, projectId);
    if (!options.dryRun) {
      for (const closed of found) {
        await replaceClosedEntryWithPullRequest(trx, projectId, closed);
      }
    }
    return found.map((closed) => ({ entryId: closed.entryId, workDate: closed.workDate, title: closed.description }));
  });
}

function hasNotes(notes: WorkNotes): boolean {
  return notes.summary !== '' || notes.cause !== '' || notes.fix !== '';
}

/** The entry text: the title, and unless its notes sit on its one issue, its notes as Issue/Cause/Fix lines. */
function entryDescription(pr: GitHubPullRequest, notes: WorkNotes, notesOnIssue: boolean): string {
  const title = orElse(pr.title, `#${String(pr.number)}`);
  const noteLines = ([['Issue', notes.summary], ['Cause', notes.cause], ['Fix', notes.fix]] as const).flatMap(([label, text]) =>
    text === '' ? [] : [`${label}: ${text}`],
  );
  return clip(notesOnIssue || noteLines.length === 0 ? title : `${title}\n${noteLines.join('\n')}`, entryLimit);
}
