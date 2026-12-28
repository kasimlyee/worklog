import 'server-only';
import * as z from 'zod';
import { ok } from '#src/lib/result.ts';
import type { Db } from '#src/server/db/client.ts';
import { isMediaKey, issueReportBody, mediaKey, mediaProblem, mediaRules, type MediaKind } from '#src/server/domain/issue-report.ts';
import { repoKey, type RepoName } from '#src/server/domain/github-work.ts';
import type { GitHubClient } from '#src/server/github/client.ts';
import type { WorkClient } from '#src/server/github/work.ts';
import { insertIssueReport, isReportedMedia } from '#src/server/repositories/issue-reports.ts';
import { selectMemberName } from '#src/server/repositories/members.ts';
import { selectPeople, selectProject } from '#src/server/repositories/projects.ts';
import { parseIsoDate, type IsoDate } from '#src/server/domain/calendar.ts';
import { headObject, presignUrl, type R2Config } from '#src/server/storage/r2.ts';
import { conflict, invalid, notFound, parseInput, type ServiceResult } from './errors.ts';
import { isUuid } from './fields.ts';
import { gitHubMessage } from './pull-requests.ts';

/*
 * BR-63: report an issue from Worklog. The browser uploads its image and video straight to
 * the private R2 bucket with presigned URLs; the issue is then opened on GitHub with
 * Worklog's token, put on the project's GitHub Project, and its files linked as Worklog
 * addresses that open only for signed-in users.
 */

export type IssueReportDeps = {
  readonly db: Db;
  readonly github: GitHubClient;
  readonly work: WorkClient;
  /** Null when R2 is not configured: no reports then. */
  readonly r2: R2Config | null;
  readonly appUrl: string;
  readonly ownerUserId: number;
  readonly ownerName: string;
  readonly fetch: typeof fetch;
  readonly now: () => Date;
  readonly newId: () => string;
};

const uploadMinutes = 15;
const viewMinutes = 10;

/** Someone the issue can be assigned to: a person with a GitHub login. */
export type Assignee = { readonly login: string; readonly name: string };

export type ReportForm =
  | { readonly available: true; readonly repositories: readonly string[]; readonly assignees: readonly Assignee[] }
  | { readonly available: false; readonly reason: string };

type LinkedProject = { readonly owner: string; readonly number: number };

async function linkedProject(db: Db, projectId: string): Promise<LinkedProject | null> {
  const project = isUuid(projectId) ? await selectProject(db, projectId) : undefined;
  if (project === undefined || project.githubOwner === null || project.githubProjectNumber === null) {
    return null;
  }
  return { owner: project.githubOwner, number: project.githubProjectNumber };
}

const fullName = (name: RepoName): string => `${name.owner}/${name.repo}`;

/** What the report form offers: the GitHub Project's repositories, or why it cannot be used. */
export async function getReportForm(deps: IssueReportDeps, projectId: string): Promise<ReportForm> {
  if (deps.r2 === null) {
    return { available: false, reason: 'Reporting needs the R2 bucket (R2_ settings), which is not set up yet.' };
  }
  const project = await linkedProject(deps.db, projectId);
  if (project === null) {
    return { available: false, reason: 'Link this project to a GitHub Project in its settings first.' };
  }
  const repositories = await deps.work.fetchProjectRepositories(project.owner, project.number);
  if (!repositories.ok) {
    return { available: false, reason: gitHubMessage(repositories.error) };
  }
  return { available: true, repositories: repositories.value.map(fullName).sort(), assignees: await assignees(deps.db) };
}

async function assignees(db: Db): Promise<readonly Assignee[]> {
  return (await selectPeople(db, false)).flatMap((person) => (person.githubLogin === null ? [] : [{ login: person.githubLogin, name: person.name }]));
}

/** The project field the sync reads as the deadline (BR-54). */
const targetDateField = 'Target date';

const uploadInput = z.object({
  kind: z.enum(['image', 'video']),
  contentType: z.string().max(100),
  size: z.number().int(),
});

export type PreparedUpload = { readonly key: string; readonly uploadUrl: string; readonly contentType: string };

/** A key and a 15-minute upload URL for one file, after checking its type and size. */
export function prepareUpload(deps: IssueReportDeps, input: unknown): ServiceResult<PreparedUpload> {
  if (deps.r2 === null) {
    return conflict('Reporting is not set up yet.');
  }
  const parsed = parseInput(uploadInput, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { kind, contentType, size } = parsed.value;
  const problem = mediaProblem(kind, contentType, size);
  if (problem !== null) {
    return invalid({ [kind]: problem });
  }
  const now = deps.now();
  const key = mediaKey(kind, contentType, deps.newId(), now);
  const uploadUrl = presignUrl(deps.r2, { method: 'PUT', key, contentType, expiresSeconds: uploadMinutes * 60, now });
  return ok({ key, uploadUrl, contentType });
}

const reportInput = z.object({
  repository: z.string().trim().min(1, 'Choose a repository.'),
  title: z.string().trim().min(1, 'Enter a title.').max(256, 'A title is at most 256 characters.'),
  description: z.string().trim().max(10000, 'A description is at most 10,000 characters.').default(''),
  imageKey: z.string().trim().default(''),
  videoKey: z.string().trim().default(''),
  assignee: z.string().trim().default(''),
  targetDate: z.string().trim().default(''),
});

/**
 * `assigned` and `dated` are null when nothing was asked for, else whether GitHub took it.
 * The sync copies the issue once it has both (BR-54).
 */
export type ReportedIssue = { readonly url: string; readonly onProject: boolean; readonly assigned: boolean | null; readonly dated: boolean | null };

async function reporterName(deps: IssueReportDeps, githubUserId: string): Promise<string> {
  if (githubUserId === String(deps.ownerUserId)) {
    return deps.ownerName;
  }
  return (await selectMemberName(deps.db, githubUserId)) ?? 'a Worklog member';
}

/** Why an uploaded file cannot be used, or null. */
async function uploadProblem(deps: IssueReportDeps, r2: R2Config, kind: MediaKind, key: string): Promise<string | null> {
  if (!isMediaKey(kind, key) || (await isReportedMedia(deps.db, key))) {
    return `Attach the ${kind} again.`;
  }
  const stored = await headObject(r2, key, { fetch: deps.fetch, now: deps.now() });
  if (stored === null) {
    return `The ${kind} did not finish uploading. Attach it again.`;
  }
  return mediaProblem(kind, stored.contentType, stored.size);
}

/** Whether the item's Target date was set (false when the project has no such date field). */
async function setTargetDate(deps: IssueReportDeps, project: LinkedProject, itemId: string, date: IsoDate): Promise<boolean> {
  const result = await deps.work.setItemDate(project.owner, project.number, itemId, targetDateField, date);
  return result.ok && result.value;
}

/** BR-63: opens the issue on GitHub and puts it on the project's GitHub Project. */
export async function reportIssue(
  deps: IssueReportDeps,
  projectId: string,
  githubUserId: string,
  input: unknown,
): Promise<ServiceResult<ReportedIssue>> {
  const r2 = deps.r2;
  if (r2 === null) {
    return conflict('Reporting is not set up yet.');
  }
  const project = await linkedProject(deps.db, projectId);
  if (project === null) {
    return isUuid(projectId) && (await selectProject(deps.db, projectId)) !== undefined
      ? conflict('Link this project to a GitHub Project in its settings first.')
      : notFound;
  }
  const parsed = parseInput(reportInput, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { repository, title, description, imageKey, videoKey, assignee, targetDate } = parsed.value;
  const login = assignee === '' ? null : (await assignees(deps.db)).find((person) => person.login.toLowerCase() === assignee.toLowerCase())?.login;
  if (login === undefined) {
    return invalid({ assignee: 'Choose someone from the list.' });
  }
  const date = targetDate === '' ? null : parseIsoDate(targetDate);
  if (date === null && targetDate !== '') {
    return invalid({ targetDate: 'Enter a date.' });
  }
  const repositories = await deps.work.fetchProjectRepositories(project.owner, project.number);
  if (!repositories.ok) {
    return conflict(gitHubMessage(repositories.error));
  }
  const target = repositories.value.find((name) => repoKey(name) === repository.toLowerCase());
  if (target === undefined) {
    return invalid({ repository: 'Choose one of the project’s repositories.' });
  }
  const errors: Record<string, string> = {};
  for (const [kind, key] of [['image', imageKey], ['video', videoKey]] as const) {
    const problem = key === '' ? null : await uploadProblem(deps, r2, kind, key);
    if (problem !== null) {
      errors[kind] = problem;
    }
  }
  if (Object.keys(errors).length > 0) {
    return invalid(errors);
  }
  const link = (key: string): string | null => (key === '' ? null : `${deps.appUrl}/media/${key}`);
  const body = issueReportBody({ description, imageUrl: link(imageKey), videoUrl: link(videoKey), reporter: await reporterName(deps, githubUserId) });
  const created = await deps.github.createIssue(target, { title, body, ...(login === null ? {} : { assignees: [login] }) });
  if (!created.ok) {
    return conflict(created.error === 'forbidden' || created.error === 'not_found_or_no_access'
      ? 'Worklog’s GitHub token may not open issues in this repository (it needs Issues: read and write).'
      : gitHubMessage(created.error));
  }
  const added = await deps.github.addIssueToProject(project.owner, project.number, created.value.id);
  const dated = date === null ? null : added.ok && (await setTargetDate(deps, project, added.value, date));
  await insertIssueReport(deps.db, {
    projectId,
    repository: fullName(target),
    title,
    githubIssueUrl: created.value.url,
    imageKey: imageKey === '' ? null : imageKey,
    videoKey: videoKey === '' ? null : videoKey,
    reportedBy: githubUserId,
  });
  const assigned = login === null ? null : created.value.assignees.some((name) => name.toLowerCase() === login.toLowerCase());
  return ok({ url: created.value.url, onProject: added.ok, assigned, dated });
}

/** BR-63: a 10-minute download URL for a reported file, or null for any other key. */
export async function mediaDownloadUrl(deps: Pick<IssueReportDeps, 'db' | 'r2' | 'now'>, key: string): Promise<string | null> {
  if (deps.r2 === null || !(isMediaKey('image', key) || isMediaKey('video', key)) || !(await isReportedMedia(deps.db, key))) {
    return null;
  }
  return presignUrl(deps.r2, { method: 'GET', key, expiresSeconds: viewMinutes * 60, now: deps.now() });
}

export const reportLimits = { image: mediaRules.image.label, video: mediaRules.video.label };
